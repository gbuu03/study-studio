'use strict';
/**
 * Spaced repetition scheduler (SM-2 variant with 4 ratings).
 * Ratings: 1 = Again, 2 = Hard, 3 = Good, 4 = Easy.
 * Intervals are stored in days (REAL); "Again" schedules the card ~10 minutes later.
 */
const { localIso } = require('./db');

const AGAIN_MIN = 10;
const MIN_DAY = 1 / 1440;
const MAX_DAYS = 3650;

function roundInterval(d) {
  d = Math.max(MIN_DAY, Math.min(MAX_DAYS, d));
  if (d >= 1) return Math.round(d);
  if (d >= 0.1) return Math.round(d * 24) / 24; // whole hours
  return Math.round(d * 1440) / 1440; // whole minutes
}

function formatInterval(days) {
  const mins = days * 1440;
  if (mins < 60) return `${Math.max(1, Math.round(mins))} phút`;
  const hours = days * 24;
  if (hours < 24) return `${Math.round(hours)} giờ`;
  if (days < 30) {
    const r = Math.round(days * 10) / 10;
    return `${Number.isInteger(r) ? r : r.toFixed(1)} ngày`;
  }
  const months = days / 30;
  if (months < 12) {
    const r = Math.round(months * 10) / 10;
    return `${Number.isInteger(r) ? r : r.toFixed(1)} tháng`;
  }
  const years = Math.round((days / 365) * 10) / 10;
  return `${Number.isInteger(years) ? years : years.toFixed(1)} năm`;
}

/** Compute the next scheduling state for a card after a rating (no I/O). */
function nextState(card, rating) {
  const isNew = !card.first_reviewed_at;
  let ease = Number(card.ease) || 2.5;
  let interval = Number(card.interval) || 0;
  let reps = Math.max(0, Number(card.reps) || 0);
  let lapses = Math.max(0, Number(card.lapses) || 0);
  rating = Math.max(1, Math.min(4, Math.round(Number(rating) || 3)));

  if (rating === 1) {
    if (!isNew) lapses += 1;
    ease = Math.max(1.3, ease - 0.2);
    reps = 0;
    interval = AGAIN_MIN / 1440;
  } else if (isNew || reps === 0) {
    // first successful review (fresh card, or relearning after a lapse)
    if (rating === 2) {
      ease = Math.max(1.3, ease - 0.15);
      interval = 0.5;
    } else if (rating === 3) {
      interval = 1;
    } else {
      ease = Math.min(3.5, ease + 0.15);
      interval = 4;
    }
    reps = 1;
  } else {
    if (rating === 2) {
      ease = Math.max(1.3, ease - 0.15);
      interval = Math.max(0.5, interval * 1.2);
    } else if (rating === 3) {
      interval = Math.max(1, interval * ease);
    } else {
      ease = Math.min(3.5, ease + 0.15);
      interval = Math.max(2, interval * ease * 1.3 + 1);
    }
    reps += 1;
  }
  return {
    ease: Math.round(ease * 1000) / 1000,
    interval: roundInterval(interval),
    reps,
    lapses,
  };
}

/**
 * Apply a rating to a card row. Returns the updated fields to persist plus metadata.
 * @param {object} card cards table row
 * @param {number} rating 1..4
 * @param {Date} [now]
 */
function applyReview(card, rating, now = new Date()) {
  const isNew = !card.first_reviewed_at;
  const before = Number(card.interval) || 0;
  const st = nextState(card, rating);
  const due = new Date(now.getTime() + st.interval * 86400000);
  return {
    ease: st.ease,
    interval: st.interval,
    reps: st.reps,
    lapses: st.lapses,
    due_at: localIso(due),
    last_reviewed_at: localIso(now),
    first_reviewed_at: card.first_reviewed_at || localIso(now),
    was_new: isNew,
    interval_before: before,
    interval_after: st.interval,
  };
}

/** Preview next interval for each rating without persisting anything. */
function preview(card, now = new Date()) {
  const out = {};
  for (const rating of [1, 2, 3, 4]) {
    const next = applyReview(card, rating, now);
    out[rating] = {
      interval: next.interval,
      days: next.interval,
      label: formatInterval(next.interval),
      due_at: next.due_at,
      ease: next.ease,
    };
  }
  return out;
}

/** Describe a card state for lists. */
function maturity(card) {
  const reps = Number(card.reps) || 0;
  if (!card.first_reviewed_at) return 'new';
  if (card.interval >= 21) return 'mature';
  if (reps === 0 || card.interval < 1) return 'learning';
  return 'young';
}

module.exports = { applyReview, preview, nextState, formatInterval, maturity, AGAIN_MIN };
