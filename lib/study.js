'use strict';
/**
 * Study analytics & planning helpers (pure DB reads, scoped per user).
 * Local date keys are YYYY-MM-DD; timestamps are local ISO strings.
 */
const { db, dayKey, addDaysKey, localIso, getSettings } = require('./db');

function dateToUTC(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}
function dateDiffKeys(a, b) {
  return Math.round((dateToUTC(b) - dateToUTC(a)) / 86400000);
}

function docSummary(doc) {
  if (!doc) return null;
  const now = localIso();
  const ready = doc.status === 'ready';
  const uidOwner = Number(doc.user_id) || 0;
  const count = (sql, ...p) => {
    try {
      const r = db.prepare(sql).get(...p);
      return r ? Number(Object.values(r)[0]) || 0 : 0;
    } catch {
      return 0;
    }
  };
  let pagesContent = 0;
  let pagesRead = 0;
  let firstContent = 1;
  let lastViewed = null;
  if (ready) {
    pagesContent = count('SELECT COUNT(*) c FROM pages WHERE doc_id=? AND aux=0', doc.id);
    pagesRead = count(
      'SELECT COUNT(*) c FROM page_progress pp JOIN pages p ON p.doc_id=pp.doc_id AND p.n=pp.n WHERE pp.doc_id=? AND pp.user_id=? AND p.aux=0 AND pp.read_at IS NOT NULL',
      doc.id,
      uidOwner
    );
    const fc = db.prepare('SELECT MIN(n) m FROM pages WHERE doc_id=? AND aux=0').get(doc.id);
    if (fc && fc.m) firstContent = fc.m;
    const lv = db.prepare('SELECT n FROM page_progress WHERE doc_id=? AND user_id=? ORDER BY last_at DESC LIMIT 1').get(doc.id, uidOwner);
    if (lv) lastViewed = lv.n;
  }
  const sections = ready ? count('SELECT COUNT(*) c FROM sections WHERE doc_id=? AND is_aux=0', doc.id) : 0;
  const concepts = ready ? count('SELECT COUNT(*) c FROM concepts WHERE doc_id=?', doc.id) : 0;
  const cardsTotal = count('SELECT COUNT(*) c FROM cards WHERE doc_id=? AND user_id=?', doc.id, uidOwner);
  const cardsDue = count(
    'SELECT COUNT(*) c FROM cards WHERE doc_id=? AND user_id=? AND suspended=0 AND first_reviewed_at IS NOT NULL AND due_at IS NOT NULL AND due_at <= ?',
    doc.id,
    uidOwner,
    now
  );
  const cardsNew = count(
    'SELECT COUNT(*) c FROM cards WHERE doc_id=? AND user_id=? AND suspended=0 AND first_reviewed_at IS NULL AND (due_at IS NULL OR due_at <= ?)',
    doc.id,
    uidOwner,
    now
  );
  const annCount = count('SELECT COUNT(*) c FROM annotations WHERE doc_id=? AND user_id=?', doc.id, uidOwner);
  return {
    id: doc.id,
    title: doc.title,
    filename: doc.filename,
    source_path: doc.source_path,
    kind: doc.kind,
    status: doc.status,
    error: doc.error || null,
    pages_total: doc.pages_total || 0,
    pages_done: doc.pages_done || 0,
    ocr_pages: doc.ocr_pages || 0,
    size_bytes: doc.size_bytes || 0,
    created_at: doc.created_at,
    updated_at: doc.updated_at,
    built_at: doc.built_at,
    pages_content: pagesContent,
    pages_read: pagesRead,
    progress: pagesContent ? Math.min(100, Math.round((pagesRead / pagesContent) * 100)) : 0,
    first_page: firstContent || 1,
    last_page: lastViewed || firstContent || 1,
    sections_count: sections,
    concepts_count: concepts,
    cards_total: cardsTotal,
    cards_due: cardsDue,
    cards_new: cardsNew,
    annotations_count: annCount,
  };
}

function docSummaryById(userId, id) {
  const doc = db.prepare('SELECT * FROM docs WHERE id=? AND user_id=?').get(id, userId);
  return doc ? docSummary(doc) : null;
}

function listDocSummaries(userId) {
  const rows = db
    .prepare("SELECT * FROM docs WHERE user_id=? ORDER BY CASE WHEN status='ready' THEN 0 ELSE 1 END, updated_at DESC")
    .all(userId);
  return rows.map(docSummary);
}

function getDayStats(userId, day) {
  let d = { seconds: 0, reviews: 0, cardsNew: 0, quizTotal: 0, quizCorrect: 0 };
  try {
    const r = db
      .prepare(
        `SELECT COALESCE(SUM(seconds),0) seconds, COALESCE(SUM(reviews),0) reviews, COALESCE(SUM(cards_new),0) cardsNew,
                COALESCE(SUM(quiz_total),0) quizTotal, COALESCE(SUM(quiz_correct),0) quizCorrect
         FROM user_daily WHERE user_id=? AND day=?`
      )
      .get(userId, day);
    if (r) d = { ...r };
  } catch {}
  let pagesRead = 0;
  try {
    pagesRead = db
      .prepare(
        `SELECT COUNT(*) c FROM page_progress pp JOIN pages p ON p.doc_id=pp.doc_id AND p.n=pp.n
         WHERE pp.user_id=? AND p.aux=0 AND pp.read_at IS NOT NULL AND pp.read_at LIKE ?`
      )
      .get(userId, day + '%').c;
  } catch {}
  return {
    day,
    seconds: Math.round(Number(d.seconds) || 0),
    reviews: Number(d.reviews) || 0,
    cardsNew: Number(d.cardsNew) || 0,
    quizTotal: Number(d.quizTotal) || 0,
    quizCorrect: Number(d.quizCorrect) || 0,
    pagesRead: Number(pagesRead) || 0,
  };
}

/** Review queue counts for today (per user). */
function reviewCounts(userId, now = new Date()) {
  const nowIso = localIso(now);
  const today = dayKey(now);
  const settings = getSettings(userId);
  const newPerDay = Math.max(0, Math.min(500, Number(settings.newPerDay) || 20));
  const due = db
    .prepare(
      "SELECT COUNT(*) c FROM cards WHERE user_id=? AND suspended=0 AND first_reviewed_at IS NOT NULL AND due_at IS NOT NULL AND due_at <= ?"
    )
    .get(userId, nowIso).c;
  const newAvailable = db
    .prepare("SELECT COUNT(*) c FROM cards WHERE user_id=? AND suspended=0 AND first_reviewed_at IS NULL AND (due_at IS NULL OR due_at <= ?)")
    .get(userId, nowIso).c;
  const newDoneRow = db
    .prepare('SELECT COUNT(*) c FROM reviews WHERE user_id=? AND was_new=1 AND reviewed_at LIKE ?')
    .get(userId, today + '%');
  const newDoneToday = Number(newDoneRow.c) || 0;
  const newRemaining = Math.max(0, newPerDay - newDoneToday);
  const newInQueue = Math.min(newAvailable, newRemaining);
  const learning = db
    .prepare("SELECT COUNT(*) c FROM cards WHERE user_id=? AND suspended=0 AND first_reviewed_at IS NOT NULL AND interval < 1 AND due_at <= ?")
    .get(userId, nowIso).c;
  return {
    due,
    learning,
    newAvailable,
    newPerDay,
    newDoneToday,
    newRemaining,
    newInQueue,
    totalQueue: due + newInQueue,
  };
}

function computePlanToday(userId, now = new Date()) {
  const row = db.prepare('SELECT * FROM plans WHERE user_id=?').get(userId);
  if (!row) return { plan: null, today: null };
  const doc = db.prepare('SELECT * FROM docs WHERE id=? AND user_id=?').get(row.doc_id, userId);
  if (!doc || doc.status !== 'ready') {
    return { plan: { ...row, docTitle: doc ? doc.title : '', status: 'nodoc' }, today: null };
  }
  const pages = db
    .prepare('SELECT n FROM pages WHERE doc_id=? AND aux=0 ORDER BY n')
    .all(row.doc_id)
    .map((r) => r.n);
  const totalPages = pages.length;
  const todayKey = dayKey(now);
  const start = row.start_date || todayKey;
  const target = row.target_date || todayKey;
  const totalDays = Math.max(1, dateDiffKeys(start, target) + 1);
  const dpw = Math.max(1, Math.min(7, Number(row.days_per_week) || 5));
  const studyDaysTotal = Math.max(1, Math.min(totalDays, Math.round((totalDays * dpw) / 7)));
  const pagesPerStudyDay = totalPages ? Math.ceil(totalPages / studyDaysTotal) : 0;
  const idx = dateDiffKeys(start, todayKey);
  const inRange = idx >= 0 && idx < totalDays;
  const beforeStart = idx < 0;
  const ended = idx >= totalDays;
  // Spread study days evenly across the plan, always including the first day (k=0 → day 0).
  const studyFlags = new Array(totalDays).fill(false);
  for (let k = 0; k < studyDaysTotal; k++) {
    studyFlags[Math.min(totalDays - 1, Math.floor((k * totalDays) / studyDaysTotal))] = true;
  }
  let studyDaysBefore = 0;
  if (idx > 0) {
    const upto = Math.min(idx, totalDays);
    for (let i = 0; i < upto; i++) if (studyFlags[i]) studyDaysBefore++;
  }
  const isStudyToday = inRange && !!studyFlags[idx];
  const plannedBefore = Math.min(totalPages, studyDaysBefore * pagesPerStudyDay);
  const plannedThroughToday = ended
    ? totalPages
    : beforeStart
      ? 0
      : isStudyToday
        ? Math.min(totalPages, (studyDaysBefore + 1) * pagesPerStudyDay)
        : plannedBefore;
  const goalTodayCount = inRange && isStudyToday ? Math.max(0, plannedThroughToday - plannedBefore) : 0;

  const progressRows = db
    .prepare(
      `SELECT pp.n, pp.read_at, pp.last_at, p.aux FROM page_progress pp
       JOIN pages p ON p.doc_id=pp.doc_id AND p.n=pp.n WHERE pp.doc_id=? AND pp.user_id=?`
    )
    .all(row.doc_id, userId);
  const readSet = new Set(progressRows.filter((r) => !r.aux && r.read_at).map((r) => r.n));
  const readTodaySet = new Set(
    progressRows.filter((r) => !r.aux && r.read_at && String(r.read_at).slice(0, 10) === todayKey).map((r) => r.n)
  );
  const readPages = readSet.size;
  const readTodayCount = readTodaySet.size;
  const todayPages = pages.slice(plannedBefore, plannedThroughToday).map((n) => ({ n, read: readSet.has(n) }));
  const unreadToday = todayPages.filter((p) => !p.read);
  const nextUnreadToday = unreadToday.length ? unreadToday[0].n : null;
  const nextUnreadAny = pages.find((n) => !readSet.has(n)) || null;
  const nextReadPage = nextUnreadToday || nextUnreadAny;
  const pagesBehind = Math.max(0, plannedThroughToday - readPages);
  const pagesAhead = Math.max(0, readPages - plannedThroughToday);
  const goalDone = goalTodayCount === 0 ? true : readTodayCount >= goalTodayCount;
  const status = beforeStart ? 'upcoming' : ended ? 'ended' : 'active';
  const daysLeft = ended ? 0 : Math.max(0, dateDiffKeys(todayKey, target));
  const daysToStart = beforeStart ? dateDiffKeys(todayKey, start) : 0;
  const minutesPerDay = Math.max(5, Math.min(720, Number(row.minutes_per_day) || 30));

  return {
    plan: {
      ...row,
      docTitle: doc.title,
      minutesPerDay,
      daysPerWeek: dpw,
      startDate: start,
      targetDate: target,
      totalPages,
      totalDays,
      studyDaysTotal,
      pagesPerStudyDay,
      dayIndex: idx,
      status,
      isStudyDayToday: isStudyToday,
      plannedBefore,
      plannedThroughToday,
      daysLeft,
      daysToStart,
      remainingPages: Math.max(0, totalPages - readPages),
    },
    today: {
      day: todayKey,
      status,
      inRange,
      isStudyDayToday: isStudyToday,
      goalTodayCount,
      readTodayCount,
      readPages,
      totalPages,
      pagesPerStudyDay,
      pagesBehind,
      pagesAhead,
      goalDone,
      plannedThroughToday,
      plannedBefore,
      todayPages,
      nextReadPage,
      minutesPerDay,
      daysLeft,
    },
  };
}

/** Build today's task list combining plan reading, flashcards and quiz. */
function todayTasks(userId, now = new Date()) {
  const todayKey = dayKey(now);
  const planInfo = computePlanToday(userId, now);
  const counts = reviewCounts(userId, now);
  const ds = getDayStats(userId, todayKey);
  let tasks = [];

  // Reading task
  if (planInfo.plan && planInfo.today) {
    const t = planInfo.today;
    const p = planInfo.plan;
    let detail;
    if (p.status === 'upcoming') detail = `Kế hoạch bắt đầu sau ${p.daysToStart} ngày`;
    else if (p.status === 'ended') detail = `Đã hết thời hạn kế hoạch — đã đọc ${t.readPages}/${t.totalPages} trang`;
    else if (!t.isStudyDayToday) detail = `Hôm nay là ngày nghỉ — đã đọc ${t.readPages}/${t.totalPages} trang`;
    else detail = `${t.readTodayCount}/${t.goalTodayCount} trang hôm nay · tổng ${t.readPages}/${t.totalPages}`;
    tasks.push({
      id: 'read',
      icon: 'book',
      title: 'Đọc tài liệu theo kế hoạch',
      detail,
      done: p.status === 'ended' ? t.readPages >= t.totalPages : t.goalDone,
      href: t.nextReadPage ? `#/read/${encodeURIComponent(p.doc_id)}/${t.nextReadPage}` : '#/plan',
      meta: p.docTitle,
      goal: t.goalTodayCount,
      progress: t.goalTodayCount ? Math.min(1, t.readTodayCount / t.goalTodayCount) : 1,
      page: t.nextReadPage,
    });
  } else if (!planInfo.plan) {
    tasks.push({
      id: 'plan',
      icon: 'calendar',
      title: 'Tạo kế hoạch học tập',
      detail: 'Chọn tài liệu, mục tiêu ngày và số ngày học mỗi tuần để có lộ trình rõ ràng.',
      done: false,
      href: '#/plan',
      meta: '',
      goal: 0,
      progress: 0,
    });
  }

  // Flashcards task
  tasks.push({
    id: 'review',
    icon: 'cards',
    title: 'Ôn tập thẻ ghi nhớ',
    detail: counts.totalQueue > 0 ? `${counts.due} thẻ đến hạn · ${counts.newInQueue} thẻ mới` : 'Không còn thẻ đến hạn',
    done: counts.totalQueue === 0 && ds.reviews > 0,
    href: '#/review',
    meta: `${ds.reviews} lượt ôn hôm nay`,
    goal: counts.totalQueue + ds.reviews > 0 ? counts.totalQueue : 0,
    progress: counts.totalQueue === 0 ? 1 : 0,
  });

  // Quiz task
  tasks.push({
    id: 'quiz',
    icon: 'quiz',
    title: 'Kiểm tra nhanh (Quiz)',
    detail: ds.quizTotal > 0 ? `Đã làm ${ds.quizTotal} câu, đúng ${ds.quizCorrect} (${Math.round((ds.quizCorrect / ds.quizTotal) * 100)}%)` : 'Làm một bài trắc nghiệm ngắn để ghi nhớ sâu hơn',
    done: ds.quizTotal >= 5,
    href: '#/quiz',
    meta: ds.quizTotal > 0 ? 'Hoàn thành' : 'Chưa làm hôm nay',
    goal: 5,
    progress: Math.min(1, ds.quizTotal / 5),
  });

  return { tasks, planInfo, counts, stats: ds };
}

function streakInfo(userId) {
  const active = new Set();
  try {
    const rows = db
      .prepare(
        `SELECT day, SUM(seconds) s, SUM(reviews) r, SUM(cards_new) cn, SUM(quiz_total) q
         FROM user_daily WHERE user_id=? GROUP BY day HAVING r > 0 OR cn > 0 OR q > 0 OR s >= 60`
      )
      .all(userId);
    for (const r of rows) active.add(r.day);
    const pr = db
      .prepare(
        `SELECT DISTINCT substr(pp.read_at, 1, 10) AS day FROM page_progress pp
         JOIN pages p ON p.doc_id=pp.doc_id AND p.n=pp.n
         WHERE pp.user_id=? AND p.aux=0 AND pp.read_at IS NOT NULL`
      )
      .all(userId);
    for (const r of pr) if (r.day) active.add(r.day);
  } catch {}
  const today = dayKey();
  let cursor = active.has(today) ? today : addDaysKey(today, -1);
  let current = 0;
  while (active.has(cursor)) {
    current++;
    cursor = addDaysKey(cursor, -1);
  }
  let best = 0;
  let run = 0;
  let prev = null;
  const days = [...active].sort();
  for (const d of days) {
    if (prev && dateDiffKeys(prev, d) === 1) run++;
    else run = 1;
    if (run > best) best = run;
    prev = d;
  }
  return { current, best, activeToday: active.has(today), totalActiveDays: active.size };
}

function heatmapData(userId, days = 182) {
  const end = dayKey();
  const start = addDaysKey(end, -(Math.max(1, days) - 1));
  const dailyMap = new Map();
  const pageMap = new Map();
  try {
    const rows = db
      .prepare(
        `SELECT day, SUM(seconds) seconds, SUM(reviews) reviews, SUM(cards_new) cardsNew, SUM(quiz_total) quizTotal, SUM(quiz_correct) quizCorrect
         FROM user_daily WHERE user_id=? AND day >= ? AND day <= ? GROUP BY day`
      )
      .all(userId, start, end);
    for (const r of rows) dailyMap.set(r.day, r);
    const prs = db
      .prepare(
        `SELECT substr(pp.read_at, 1, 10) AS day, COUNT(*) c FROM page_progress pp
         JOIN pages p ON p.doc_id=pp.doc_id AND p.n=pp.n
         WHERE pp.user_id=? AND p.aux=0 AND pp.read_at IS NOT NULL AND substr(pp.read_at, 1, 10) >= ? AND substr(pp.read_at, 1, 10) <= ?
         GROUP BY day`
      )
      .all(userId, start, end);
    for (const r of prs) pageMap.set(r.day, Number(r.c) || 0);
  } catch {}
  const out = [];
  let cur = start;
  let guard = 0;
  while (cur <= end && guard++ < 1000) {
    const d = dailyMap.get(cur) || {};
    const pagesRead = pageMap.get(cur) || 0;
    const obj = {
      day: cur,
      seconds: Math.round(Number(d.seconds) || 0),
      reviews: Number(d.reviews) || 0,
      cardsNew: Number(d.cardsNew) || 0,
      quizTotal: Number(d.quizTotal) || 0,
      quizCorrect: Number(d.quizCorrect) || 0,
      pagesRead,
      active: false,
    };
    obj.active = obj.reviews > 0 || obj.cardsNew > 0 || obj.quizTotal > 0 || obj.pagesRead > 0 || obj.seconds >= 60;
    out.push(obj);
    cur = addDaysKey(cur, 1);
  }
  return out;
}

function dashboardData(userId) {
  const now = new Date();
  const docs = listDocSummaries(userId);
  const todayKey = dayKey(now);
  const { tasks, planInfo, counts, stats } = todayTasks(userId, now);
  const streak = streakInfo(userId);
  const heatmap = heatmapData(userId, 119);
  const recentAttempts = db
    .prepare(
      `SELECT q.id, q.doc_id AS docId, q.scope, q.taken_at AS takenAt, q.total, q.correct, d.title AS docTitle
       FROM quiz_attempts q LEFT JOIN docs d ON d.id=q.doc_id WHERE q.user_id=? ORDER BY q.id DESC LIMIT 4`
    )
    .all(userId);
  const total = {
    docs: docs.length,
    docsReady: docs.filter((d) => d.status === 'ready').length,
    pagesContent: docs.reduce((a, d) => a + d.pages_content, 0),
    pagesRead: docs.reduce((a, d) => a + d.pages_read, 0),
    cardsTotal: docs.reduce((a, d) => a + d.cards_total, 0),
    cardsDue: counts.due,
    cardsNew: counts.newInQueue,
    queueTotal: counts.totalQueue,
  };

  // ---- Weekly summary (last 7 days ending today) ----
  const weekDays = heatmap.slice(-7);
  const week = {
    days: weekDays.map((x) => ({
      day: x.day, seconds: x.seconds, reviews: x.reviews, cardsNew: x.cardsNew,
      quizTotal: x.quizTotal, quizCorrect: x.quizCorrect, pagesRead: x.pagesRead, active: x.active,
    })),
    seconds: weekDays.reduce((a, x) => a + x.seconds, 0),
    reviews: weekDays.reduce((a, x) => a + x.reviews, 0),
    cardsNew: weekDays.reduce((a, x) => a + x.cardsNew, 0),
    quizTotal: weekDays.reduce((a, x) => a + x.quizTotal, 0),
    quizCorrect: weekDays.reduce((a, x) => a + x.quizCorrect, 0),
    pagesRead: weekDays.reduce((a, x) => a + x.pagesRead, 0),
    activeDays: weekDays.filter((x) => x.active).length,
  };
  const settings = getSettings(userId);
  const newPerDay = Math.max(0, Math.min(500, Number(settings.newPerDay) || 20));
  const plan = planInfo.plan;
  const timeGoalMin = plan ? Math.max(5, plan.minutesPerDay * plan.daysPerWeek) : 150;
  const weeklyGoals = [
    { id: 'time', label: 'Thời gian học', value: week.seconds, target: timeGoalMin * 60, kind: 'time' },
    { id: 'reviews', label: 'Lượt ôn thẻ', value: week.reviews, target: Math.max(20, newPerDay * 5), kind: 'count' },
    { id: 'days', label: 'Ngày học', value: week.activeDays, target: plan ? plan.daysPerWeek : 5, kind: 'count' },
  ];

  // ---- Due forecast: next 7 days (overdue cards counted into today) ----
  const dueMap = new Map();
  try {
    const rows = db
      .prepare(
        `SELECT substr(due_at, 1, 10) AS day, COUNT(*) AS c FROM cards
         WHERE user_id=? AND suspended=0 AND first_reviewed_at IS NOT NULL AND due_at IS NOT NULL GROUP BY day`
      )
      .all(userId);
    for (const r of rows) dueMap.set(r.day, Number(r.c) || 0);
  } catch {}
  let overdue = 0;
  for (const [day, c] of dueMap) if (day < todayKey) overdue += c;
  const dueForecast = [];
  for (let i = 0; i < 7; i++) {
    const dk = addDaysKey(todayKey, i);
    dueForecast.push({ day: dk, count: (dueMap.get(dk) || 0) + (i === 0 ? overdue : 0) });
  }

  // ---- Recent notes / highlights / bookmarks ----
  let recentNotes = [];
  try {
    recentNotes = db
      .prepare(
        `SELECT a.id, a.doc_id AS docId, a.page, a.section_id AS sectionId, a.kind, a.text, a.note, a.color,
                a.created_at AS createdAt, d.title AS docTitle, s.title AS sectionTitle
         FROM annotations a LEFT JOIN docs d ON d.id=a.doc_id LEFT JOIN sections s ON s.id=a.section_id
         WHERE a.user_id=? ORDER BY a.created_at DESC, a.rowid DESC LIMIT 4`
      )
      .all(userId);
  } catch {}

  // ---- First card in today's review queue (dashboard flashcard peek) ----
  let nextReviewCard = null;
  try {
    const selectCard = `SELECT c.id, c.doc_id AS docId, c.page, c.front, c.first_reviewed_at AS firstReviewedAt,
                               s.title AS sectionTitle, d.title AS docTitle
                        FROM cards c LEFT JOIN sections s ON s.id=c.section_id LEFT JOIN docs d ON d.id=c.doc_id
                        WHERE c.user_id=? AND c.suspended=0 AND `;
    const nowIso = localIso(now);
    const dueCard = db
      .prepare(selectCard + `c.first_reviewed_at IS NOT NULL AND c.due_at IS NOT NULL AND c.due_at <= ? ORDER BY c.due_at ASC, c.rowid ASC LIMIT 1`)
      .get(userId, nowIso);
    if (dueCard) nextReviewCard = { ...dueCard, isNew: false };
    else if (counts.newInQueue > 0) {
      const newCard = db
        .prepare(selectCard + `c.first_reviewed_at IS NULL AND (c.due_at IS NULL OR c.due_at <= ?) ORDER BY c.created_at ASC, c.rowid ASC LIMIT 1`)
        .get(userId, nowIso);
      if (newCard) nextReviewCard = { ...newCard, isNew: true };
    }
  } catch {}

  return {
    day: todayKey,
    docs,
    total,
    todayStats: stats,
    counts,
    planInfo,
    tasks,
    streak,
    heatmap,
    recentAttempts,
    weekly: week,
    weeklyGoals,
    dueForecast,
    recentNotes,
    nextReviewCard,
    settings: { newPerDay, studentName: settings.studentName || '' },
  };
}

function statsData(userId) {
  const now = new Date();
  const todayKey = dayKey(now);
  const docs = listDocSummaries(userId);
  const heatmap = heatmapData(userId, 371);
  const last30 = heatmap.slice(-30);
  const totals = {
    seconds: heatmap.reduce((a, d) => a + d.seconds, 0),
    reviews: heatmap.reduce((a, d) => a + d.reviews, 0),
    cardsNew: heatmap.reduce((a, d) => a + d.cardsNew, 0),
    quizTotal: heatmap.reduce((a, d) => a + d.quizTotal, 0),
    quizCorrect: heatmap.reduce((a, d) => a + d.quizCorrect, 0),
    pagesRead: heatmap.reduce((a, d) => a + d.pagesRead, 0),
  };
  // all-time totals (user_daily may have older rows than 371 days)
  try {
    const r = db
      .prepare(
        'SELECT COALESCE(SUM(seconds),0) seconds, COALESCE(SUM(reviews),0) reviews, COALESCE(SUM(cards_new),0) cardsNew, COALESCE(SUM(quiz_total),0) quizTotal, COALESCE(SUM(quiz_correct),0) quizCorrect FROM user_daily WHERE user_id=?'
      )
      .get(userId);
    totals.seconds = Math.round(r.seconds || 0);
    totals.reviews = r.reviews || 0;
    totals.cardsNew = r.cardsNew || 0;
    totals.quizTotal = r.quizTotal || 0;
    totals.quizCorrect = r.quizCorrect || 0;
    totals.pagesRead = db
      .prepare(
        `SELECT COUNT(*) c FROM page_progress pp JOIN pages p ON p.doc_id=pp.doc_id AND p.n=pp.n
         WHERE pp.user_id=? AND p.aux=0 AND pp.read_at IS NOT NULL`
      )
      .get(userId).c;
  } catch {}
  const cards = { total: 0, new: 0, learning: 0, young: 0, mature: 0, suspended: 0, due: 0 };
  const allCards = db.prepare('SELECT * FROM cards WHERE user_id=?').all(userId);
  const nowIso = localIso(now);
  const { maturity } = require('./srs');
  for (const c of allCards) {
    cards.total++;
    if (c.suspended) cards.suspended++;
    else {
      cards[maturity(c)]++;
      if (c.first_reviewed_at && c.due_at && c.due_at <= nowIso) cards.due++;
    }
  }
  const ratingRows = db.prepare('SELECT rating, COUNT(*) c FROM reviews WHERE user_id=? GROUP BY rating').all(userId);
  const ratings = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const r of ratingRows) ratings[r.rating] = r.c;
  const quizAgg = db
    .prepare('SELECT COUNT(*) attempts, COALESCE(SUM(total),0) total, COALESCE(SUM(correct),0) correct FROM quiz_attempts WHERE user_id=?')
    .get(userId);
  const perDoc = docs.map((d) => {
    const time = db.prepare('SELECT COALESCE(SUM(seconds),0) s FROM user_daily WHERE user_id=? AND doc_id=?').get(userId, d.id).s;
    const rev = db.prepare('SELECT COUNT(*) c FROM reviews WHERE user_id=? AND doc_id=?').get(userId, d.id).c;
    const quiz = db
      .prepare('SELECT COALESCE(SUM(total),0) total, COALESCE(SUM(correct),0) correct, COUNT(*) attempts FROM quiz_attempts WHERE user_id=? AND doc_id=?')
      .get(userId, d.id);
    return {
      id: d.id,
      title: d.title,
      status: d.status,
      pages_content: d.pages_content,
      pages_read: d.pages_read,
      progress: d.progress,
      seconds: Math.round(time || 0),
      reviews: rev,
      cards_total: d.cards_total,
      cards_due: d.cards_due,
      cards_new: d.cards_new,
      quiz_attempts: quiz.attempts || 0,
      quiz_total: quiz.total || 0,
      quiz_correct: quiz.correct || 0,
    };
  });
  return {
    day: todayKey,
    streak: streakInfo(userId),
    totals,
    cards,
    ratings,
    quiz: {
      attempts: quizAgg.attempts || 0,
      total: quizAgg.total || 0,
      correct: quizAgg.correct || 0,
      accuracy: quizAgg.total ? Math.round((quizAgg.correct / quizAgg.total) * 100) : 0,
    },
    heatmap,
    last30,
    perDoc,
  };
}

function docDetailSections(docId) {
  return db
    .prepare(
      `SELECT id, parent_id AS parentId, level, number, title, page_start AS pageStart, page_end AS pageEnd,
              order_idx AS orderIdx, is_aux AS isAux
       FROM sections WHERE doc_id=? ORDER BY order_idx, id`
    )
    .all(docId);
}

module.exports = {
  docSummary,
  docSummaryById,
  listDocSummaries,
  getDayStats,
  reviewCounts,
  computePlanToday,
  todayTasks,
  streakInfo,
  heatmapData,
  dashboardData,
  statsData,
  docDetailSections,
  dateDiffKeys,
};
