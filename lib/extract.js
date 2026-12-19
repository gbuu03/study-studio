'use strict';
/**
 * Extractive study-material generation:
 *  - definitions & lists extracted from document blocks (no LLM needed)
 *  - flashcards templates
 *  - multiple-choice quiz generation
 */

const STOPWORDS = new Set(
  'a an the of and for to in on with as at by from into or within all its their other is are be been being that this these those it they we you i not no but if when then than so such each any some more most can may will shall should would could about between through during before after above below up down out off over under again further once here there both few many much own same too very just also via per vs'.split(
    ' '
  )
);

const BAD_TERM_START = new Set(
  'it this that these those they them there here such each both some many most one two three all any every no not when if while although because however therefore thus then also in on at for with by to from of as and or but so which who what where why how we you i he she his her its their our your my following figure table exhibit section chapter appendix note notes source example examples step steps see using used based case figure'.split(
    ' '
  )
);

const VERB_RE =
  /\b(is|are|was|were|be|been|being|has|have|had|do|does|did|will|would|can|could|should|may|might|must|shall|refers?|include[sd]?|meaning|means|describe[sd]?|involve[sd]?|require[sd]?|represent?s?|consist?s?|contain?s?|provides?|allow?s?|enable?s?|ensures?|helps?|creates?|makes?|uses?|defines?|determines?|establishes?|supports?|addresses?)\b/i;

function splitSentences(text) {
  if (!text) return [];
  let s = String(text)
    .replace(/\u00ad/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Protect common abbreviations and version/decimal numbers
  s = s.replace(
    /\b(e\.g|i\.e|etc|vs|Fig|Figs|No|Nos|al|Inc|Ltd|Co|Dr|Mr|Mrs|Ms|St|approx|cf|Ch|Sec|Vol|pp|p|ed|eds|edn|rev|Est|Dept|Univ|Prof|Sr|Jr)\./gi,
    (m) => m.slice(0, -1) + '\u2234'
  );
  s = s.replace(/(\d)\.(?=\d)/g, '$1\u2234');
  // Protect single-letter list markers like "a." at start of sentences
  const parts = s.split(/(?<=[.!?])\s+(?=[A-Z"“(])/);
  return parts.map((p) => p.replace(/\u2234/g, '.').trim()).filter((p) => p.length > 0);
}

function cleanText(s) {
  return String(s || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();
}

function cleanDef(s) {
  let d = cleanText(s)
    .replace(/^[\s“"'(\-–—]+/, '')
    .replace(/[\s]+$/, '');
  return d;
}

function okDef(def) {
  if (!def) return false;
  const len = def.length;
  if (len < 28 || len > 430) return false;
  const words = def.split(/\s+/);
  if (words.length < 6 || words.length > 75) return false;
  if (!/[a-z]{3}/.test(def)) return false;
  if (/^(see |source:|note:|figure |table |exhibit )/i.test(def)) return false;
  return true;
}

function validateTerm(raw) {
  let t = cleanText(raw)
    .replace(/^[("'“”\[]+/, '')
    .trim();
  if (/\)$/.test(t) && !/\(/.test(t)) t = t.replace(/\)+$/, '');
  t = t.replace(/["'“”\],.;:]+$/, '').trim();
  t = t.replace(/^(the|a|an)\s+/i, '').trim();
  if (t.length < 3 || t.length > 64) return null;
  if (!/^[A-Z0-9]/.test(t)) return null;
  if (/[,;:!?"“”]/.test(t)) return null;
  if (/\.\s/.test(t)) return null;
  const words = t.split(/\s+/);
  if (words.length < 1 || words.length > 6) return null;
  const first = words[0].toLowerCase().replace(/[^a-z]/g, '');
  if (BAD_TERM_START.has(first)) return null;
  if (words.length > 1 && BAD_TERM_START.has(words[1].toLowerCase().replace(/[^a-z]/g, '')) && /^(it|this|that|there|here|they|which|what)$/i.test(words[1])) return null;
  if (words.some((w) => /^(that|which|who|whom|whose|where|when|while|because|although|however|therefore)$/i.test(w))) return null;
  if (VERB_RE.test(t)) return null;
  const nonStop = words.filter((w) => !STOPWORDS.has(w.toLowerCase().replace(/[^a-z]/g, '')));
  if (!nonStop.length) return null;
  if (!/[A-Za-z]{2}/.test(t)) return null;
  // Normalize internal parenthetical acronym whitespace
  t = t.replace(/\s*\(\s*([A-Z]{2,8})\s*\)/, ' ($1)');
  return t;
}

/** Relaxed validator for glossary entries, which usually start with a lower-case term. */
function validateGlossaryTerm(raw) {
  let t = cleanText(raw)
    .replace(/^[("'“”\[]+/, '')
    .trim();
  if (/\)$/.test(t) && !/\(/.test(t)) t = t.replace(/\)+$/, '');
  t = t.replace(/["'“”\],.;:]+$/, '').trim();
  if (t.length < 3 || t.length > 64) return null;
  if (/[,;:!?"“”]/.test(t)) return null;
  if (/\.\s/.test(t)) return null;
  const words = t.split(/\s+/);
  if (words.length < 1 || words.length > 7) return null;
  const first = words[0].toLowerCase().replace(/[^a-z]/g, '');
  if (BAD_TERM_START.has(first)) return null;
  if (VERB_RE.test(t)) return null;
  if (words.some((w) => /^(that|which|who|whom|whose|where|when|while|because|although|however|therefore)$/i.test(w))) return null;
  const nonStop = words.filter((w) => !STOPWORDS.has(w.toLowerCase().replace(/[^a-z]/g, '')));
  if (!nonStop.length) return null;
  if (!/[A-Za-z]{2}/.test(t)) return null;
  return t;
}

/**
 * Try to pull a definition out of one sentence.
 * Returns {term, definition, strength} or null.
 */
function definitionFromSentence(sentence) {
  const s = cleanText(sentence);
  if (s.length < 40 || s.length > 560) return null;

  // 1) "X refers to ...", "X is defined as ...", "X means ..."
  let m = /^(.{3,78}?)\s+(refers? to|is defined as|are defined as|is described as|are described as|means?)\s+(.{25,})$/i.exec(s);
  if (m) {
    const term = validateTerm(m[1]);
    let def = cleanDef(m[3]);
    if (term && okDef(def)) {
      if (!/[.!?]$/.test(def)) def += '.';
      return { term, definition: def, strength: 3 };
    }
  }

  // 2) "X is/are ..."
  m = /^(.{3,72}?)\s+(is|are)\s+(.{25,})$/.exec(s);
  if (m) {
    const term = validateTerm(m[1]);
    let def = cleanDef(m[3]);
    if (term && term.split(/\s+/).length <= 5 && okDef(def)) {
      // reject awkward starts
      if (!/^(also|still|even|only|just|already|yet|now|today|then|not|never|always|often|usually|typically|generally|commonly|considered|regarded|seen|known|used|termed|called)\b/i.test(def)) {
        if (!/[.!?]$/.test(def)) def += '.';
        return { term, definition: def, strength: 2 };
      }
    }
  }

  // 3) Glossary style: "Term. Rest of definition ..."
  m = /^([A-Z][A-Za-z0-9 \-/(),'&]{2,55}?)\.\s+([A-Z].{25,})$/.exec(s);
  if (m) {
    const term = validateTerm(m[1]);
    let def = cleanDef(m[2]);
    if (term && okDef(def)) {
      const tl = term.toLowerCase();
      const dl = def.toLowerCase();
      // good sign if the definition repeats the term (glossary entries almost always do)
      if (dl.startsWith(tl) || dl.includes(' ' + tl + ' ')) {
        if (!/[.!?]$/.test(def)) def += '.';
        return { term, definition: def, strength: 2 };
      }
    }
  }

  // 4) "Term: definition ..." (often in bulleted lists)
  m = /^([A-Z][A-Za-z0-9 \-/'&]{2,45}?):\s+(.{28,})$/.exec(s);
  if (m) {
    const term = validateTerm(m[1]);
    let def = cleanDef(m[2]);
    if (term && term.split(/\s+/).length <= 4 && okDef(def)) {
      if (!/[.!?]$/.test(def)) def += '.';
      return { term, definition: def, strength: 1 };
    }
  }
  return null;
}

function shortPrompt(prompt, max = 200) {
  let p = cleanText(prompt).replace(/:\s*$/, '');
  if (p.length > max) {
    const cut = p.slice(0, max);
    const sp = cut.lastIndexOf(' ');
    p = cut.slice(0, sp > 60 ? sp : max).replace(/[,;:\-–—\s]+$/, '') + '…';
  }
  return p;
}

function cleanListItem(text, max = 170) {
  let t = cleanText(text).replace(/^[•●▪◦\-–—*]\s*/, '');
  if (t.length > max) {
    // Prefer first sentence if it's informative
    const dot = t.indexOf('. ');
    if (dot > 25 && dot < max) return t.slice(0, dot + 1);
    const cut = t.slice(0, max);
    const sp = cut.lastIndexOf(' ');
    return cut.slice(0, sp > 60 ? sp : max).replace(/[,;:\-–—\s]+$/, '') + '…';
  }
  return t;
}

/** Split a merged block that contains consecutive glossary entries ("... mgmt. assumption.A factor ..."). */
function splitGlossaryChunks(text) {
  const re = /[.!?]\s*(?=[a-z][A-Za-z0-9()\/&,'’\- ]{1,38}\.\s*[A-Z"“])/g;
  const cuts = [];
  let m;
  while ((m = re.exec(text))) {
    const prev = text[m.index - 1] || '';
    const prev2 = text[m.index - 2] || '';
    // skip single-letter abbreviations like "e.g." / "i.e."
    if (/[A-Za-z]/.test(prev) && (prev2 === '.' || prev2 === ' ')) continue;
    cuts.push(m.index + 1);
  }
  if (!cuts.length) return [text];
  const out = [];
  let start = 0;
  for (const c of cuts) {
    if (c - start > 25 && text.length - c > 25) {
      out.push(text.slice(start, c).trim());
      start = c;
    }
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

/**
 * Extract definitions & list-prompts from ordered blocks [{k,t,p}].
 */
function extractConcepts(blocks, { maxDefs = 12, maxLists = 6 } = {}) {
  const out = [];
  const seen = new Set();
  let defCount = 0;
  let listCount = 0;

  const pushDef = (d, page) => {
    const key = d.term.toLowerCase();
    if (seen.has(key)) return false;
    if (out.some((c) => c.kind === 'def' && norm(c.definition) === norm(d.definition))) return false;
    seen.add(key);
    out.push({ kind: 'def', term: d.term, definition: d.definition, page, strength: d.strength });
    defCount++;
    return true;
  };

  // Detect glossary-style sections: many blocks shaped "term. Definition sentence ..."
  let glossaryHits = 0;
  for (const b of blocks) {
    if (b.k === 'h' || b.k === 'cap') continue;
    const tx0 = cleanText(b.t || '');
    if (tx0.length >= 45 && /^[A-Za-z][A-Za-z0-9()\/&,'’\- ]{2,58}?\.\s*[A-Z"“]/.test(tx0)) glossaryHits++;
  }
  const glossaryMode = glossaryHits >= 8 && (glossaryHits >= blocks.length * 0.12 || glossaryHits >= 50);
  const defCap = glossaryMode ? Math.max(maxDefs, 420) : maxDefs;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    let text = cleanText(b.t || '');
    if (!text) continue;
    if (b.k === 'h' || b.k === 'cap') continue;

    // ---- glossary entries: "term. Definition ..." ----
    if (glossaryMode && b.k === 'p' && defCount < defCap) {
      let pushedAny = false;
      for (const chunk of splitGlossaryChunks(text)) {
        if (defCount >= defCap) break;
        const cleanChunk = chunk.replace(/^[e@©•●○▪◦·*°]\s+(?=[A-Z])/, '');
        const gm = /^([A-Za-z][A-Za-z0-9()\/&,'’\- ]{2,64}?)\.\s*([A-Z"“].{18,})$/.exec(cleanChunk);
        if (!gm) continue;
        const term = validateGlossaryTerm(gm[1]);
        if (!term) continue;
        let def = cleanDef(gm[2]);
        if (!okDef(def) || def.length > 430) continue;
        if (!/[.!?]$/.test(def)) def += '.';
        if (pushDef({ term, definition: def, strength: 2 }, b.p)) pushedAny = true;
      }
      if (pushedAny) continue;
    }

    // strip stray OCR bullet glyph that was attached to the start of a paragraph
    text = text.replace(/^[e@©•●○▪◦·*°]\s+(?=[A-Z])/, '');

    // ---- lists: paragraph ending with ':' followed by 2+ list items ----
    if (b.k === 'p' && /:\s*$/.test(text) && listCount < maxLists && !/^(note|source|figure|table|exhibit)\b/i.test(text)) {
      const items = [];
      let j = i + 1;
      while (j < blocks.length && blocks[j].k === 'li' && items.length < 13) {
        const it = cleanListItem(blocks[j].t);
        if (it) items.push(it);
        j++;
      }
      const prompt = shortPrompt(text);
      const totalLen = items.reduce((a, s) => a + s.length, 0);
      if (items.length >= 2 && items.length <= 12 && totalLen <= 680 && prompt.length >= 12 && prompt.length <= 200) {
        const key = 'list:' + norm(prompt);
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ kind: 'list', term: prompt, definition: items.join('\n'), page: b.p, strength: 2 });
          listCount++;
        }
      }
      // still allow definition extraction from this paragraph below
    }

    if (defCount >= defCap) continue;
    if (text.length > 2600) continue;
    const sents = splitSentences(text);
    for (const snt of sents.slice(0, 8)) {
      if (defCount >= defCap) break;
      const d = definitionFromSentence(snt);
      if (d) pushDef(d, b.p);
    }
  }
  return out;
}

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function conceptToCard(c) {
  if (c.kind === 'def') {
    return {
      kind: 'def',
      front: `“${c.term}” là gì?`,
      back: c.definition,
      page: c.page,
      sectionId: c.section_id ?? c.sectionId ?? null,
    };
  }
  const items = String(c.definition || '').split('\n').filter(Boolean);
  return {
    kind: 'list',
    front: `Liệt kê theo tài liệu:\n“${c.term}”`,
    back: items.map((t, i) => `${i + 1}. ${t}`).join('\n'),
    page: c.page,
    sectionId: c.section_id ?? c.sectionId ?? null,
  };
}

function shuffle(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function clip(s, n = 230) {
  s = cleanText(s);
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const sp = cut.lastIndexOf(' ');
  return cut.slice(0, sp > 80 ? sp : n).replace(/[,;:\-–—\s]+$/, '') + '…';
}

/**
 * Build multiple-choice questions from definition concepts.
 * defs: [{term, definition, page, section_id, chapter_id?, section_title?}]
 */
function buildQuiz(defs, count = 10, rng = Math.random) {
  const pool = [];
  const seenTerms = new Set();
  const seenDefs = new Set();
  for (const c of defs) {
    if (!c || !c.term || !c.definition) continue;
    const d = cleanText(c.definition);
    if (d.length < 28 || d.length > 340) continue;
    const tk = norm(c.term);
    const dk = norm(d).slice(0, 90);
    if (seenTerms.has(tk) || seenDefs.has(dk)) continue;
    seenTerms.add(tk);
    seenDefs.add(dk);
    pool.push({
      term: c.term,
      definition: d,
      page: c.page,
      sectionId: c.section_id ?? null,
      chapterId: c.chapter_id ?? null,
      sectionTitle: c.section_title || '',
    });
  }
  if (pool.length < 5) return { error: 'not_enough_concepts', pool: pool.length };

  const picked = shuffle(pool, rng).slice(0, Math.min(count, pool.length));
  const questions = [];
  picked.forEach((c, idx) => {
    const others = pool.filter((x) => norm(x.term) !== norm(c.term));
    // prefer distractors from the same chapter, similar length
    let same = others.filter((x) => c.chapterId && x.chapterId === c.chapterId);
    let rest = others.filter((x) => !same.includes(x));
    const byLen = (a, b) => Math.abs(a.definition.length - c.definition.length) - Math.abs(b.definition.length - c.definition.length);
    same = shuffle(same, rng).slice(0, 6).sort(byLen);
    rest = shuffle(rest, rng).slice(0, 14).sort(byLen);
    const candidates = [...same, ...rest];
    const distract = [];
    const usedKeys = new Set([norm(c.term)]);
    for (const d of candidates) {
      if (distract.length >= 3) break;
      const k = norm(d.term);
      if (usedKeys.has(k)) continue;
      if (norm(d.definition).slice(0, 60) === norm(c.definition).slice(0, 60)) continue;
      usedKeys.add(k);
      distract.push(d);
    }
    if (distract.length < 3) return;

    const mode = idx % 3 === 2 ? 'def' : 'term'; // 1/3 ask "which definition", 2/3 ask "which term"
    let question, options, answerIdx;
    if (mode === 'term') {
      question = `Khái niệm nào được định nghĩa như sau?\n\n“${clip(c.definition, 300)}”`;
      options = shuffle([c.term, ...distract.map((d) => d.term)], rng);
      answerIdx = options.indexOf(c.term);
    } else {
      question = `Định nghĩa nào dưới đây mô tả “${c.term}”?`;
      options = shuffle([clip(c.definition, 240), ...distract.map((d) => clip(d.definition, 240))], rng);
      answerIdx = options.indexOf(clip(c.definition, 240));
      if (answerIdx < 0) return;
    }
    questions.push({
      id: 'q' + idx + '_' + Math.floor(rng() * 1e6).toString(36),
      type: 'mcq',
      mode,
      question,
      options,
      answer: answerIdx,
      term: c.term,
      definition: c.definition,
      page: c.page,
      sectionId: c.sectionId,
      explain: c.sectionTitle ? `Nguồn: ${c.sectionTitle} — trang ${c.page}` : `Nguồn: trang ${c.page}`,
    });
  });
  if (!questions.length) return { error: 'not_enough_concepts', pool: pool.length };
  return { questions, pool: pool.length };
}

module.exports = {
  splitSentences,
  validateTerm,
  definitionFromSentence,
  extractConcepts,
  conceptToCard,
  buildQuiz,
  norm,
  clip,
  cleanText,
  shortPrompt,
};
