// Priority Calculation, 15-Day Self-Assessment Spaced Repetition & Tutor Analytics Engine
import { SCIENCE_SUBJECTS, SYLLABUS_UNITS, ALL_TOPICS } from './syllabus.js';

export const REVIEW_INTERVAL_DAYS = 15;
const MS_PER_DAY = 1000 * 60 * 60 * 24;

export const PRIORITY_BANDS = {
  0: {
    key: 'critical',
    label: 'Critical Priority',
    shortLabel: 'Critical (0★)',
    description: 'Not confident at all — schedule first',
    badgeClass: 'band-critical'
  },
  1: {
    key: 'high',
    label: 'High Priority',
    shortLabel: 'High (1★)',
    description: 'Low confidence — needs focused tutoring & practice',
    badgeClass: 'band-high'
  },
  2: {
    key: 'medium',
    label: 'Medium Priority',
    shortLabel: 'Medium (2★)',
    description: 'Developing confidence — consolidate with exam questions',
    badgeClass: 'band-medium'
  },
  3: {
    key: 'maintain',
    label: 'Confident',
    shortLabel: 'Confident (3★)',
    description: 'Very confident — occasional spaced recall',
    badgeClass: 'band-maintain'
  }
};

export function getActiveTopics(tier) {
  if (tier === 'foundation') {
    return ALL_TOPICS.filter(t => !t.htOnly);
  }
  return ALL_TOPICS;
}

export function getActiveUnits(tier) {
  return SYLLABUS_UNITS.map(u => ({
    ...u,
    topics: tier === 'foundation' ? u.topics.filter(t => !t.htOnly) : u.topics
  })).filter(u => u.topics.length > 0);
}

function startOfLocalDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Returns full progress and 15-day self-assessment metadata for a topic.
 */
export function getTopicReviewMeta(topicId, state, now = new Date()) {
  const hist = state.ratingHistory && Array.isArray(state.ratingHistory[topicId])
    ? state.ratingHistory[topicId]
    : [];
  const currentRating = state.ratings ? state.ratings[topicId] : undefined;
  const isRated = currentRating === 0 || currentRating === 1 || currentRating === 2 || currentRating === 3;

  if (!isRated) {
    return {
      isRated: false,
      lastRatedAt: null,
      firstRatedAt: null,
      firstRating: null,
      latestRating: null,
      delta: 0,
      reviewCount: 0,
      daysSinceRated: null,
      nextReviewDate: null,
      daysUntilReview: null,
      isDueForReview: false,
      isDueSoon: false
    };
  }

  const firstEntry = hist.length > 0 ? hist[0] : { rating: currentRating, date: state.updatedAt || now.toISOString() };
  const lastEntry = hist.length > 0 ? hist[hist.length - 1] : firstEntry;

  const firstRatedAt = new Date(firstEntry.date);
  const lastRatedAt = new Date(lastEntry.date);
  const todayStart = startOfLocalDay(now);
  const lastDayStart = startOfLocalDay(Number.isNaN(lastRatedAt.getTime()) ? now : lastRatedAt);

  const daysSinceRated = Math.max(0, Math.round((todayStart.getTime() - lastDayStart.getTime()) / MS_PER_DAY));
  const nextReviewDate = new Date(lastDayStart.getTime() + REVIEW_INTERVAL_DAYS * MS_PER_DAY);
  const daysUntilReview = Math.max(0, REVIEW_INTERVAL_DAYS - daysSinceRated);
  const isDueForReview = daysSinceRated >= REVIEW_INTERVAL_DAYS;
  const isDueSoon = !isDueForReview && daysUntilReview <= 3;

  const firstRating = firstEntry.rating;
  const latestRating = currentRating;
  const delta = latestRating - firstRating;

  return {
    isRated: true,
    lastRatedAt,
    firstRatedAt,
    firstRating,
    latestRating,
    delta,
    reviewCount: Math.max(1, hist.length),
    daysSinceRated,
    nextReviewDate,
    daysUntilReview,
    isDueForReview,
    isDueSoon
  };
}

/**
 * Calculates a transparent numeric urgency score (0..135+) for every rated topic:
 * - Confidence rating drives the primary tier:
 *     0 stars = 100 base points (Critical)
 *     1 star  = 70 base points  (High)
 *     2 stars = 40 base points  (Medium)
 *     3 stars = 10 base points  (Maintain)
 * - 15-day self-assessment due (+14 pts — prompts spaced recall)
 * - Paper 1 exams come first in May 2027 (+12 pts)
 * - Subject exam proximity order: Biology 11 May (+6), Chemistry 17 May (+4), Physics 25 May (+2)
 * - Required Practical included (+6 pts — high exam mark value)
 * - Pinned by Tutor or Student (+20 pts + top sort override)
 */
export function computeTopicPriority(topic, rating, isPinned = false, isDueForReview = false) {
  const baseByStar = { 0: 100, 1: 70, 2: 40, 3: 10 };
  const base = baseByStar[rating] ?? 0;
  const reviewBoost = isDueForReview ? 14 : 0;
  const paperBoost = topic.paper === 1 ? 12 : 0;
  const subjMeta = SCIENCE_SUBJECTS[topic.subject];
  const examOrderBoost = subjMeta ? (4 - subjMeta.examOrder) * 2 : 0;
  const rpBoost = topic.practicals && topic.practicals.length > 0 ? 6 : 0;
  const pinBoost = isPinned ? 20 : 0;

  return base + reviewBoost + paperBoost + examOrderBoost + rpBoost + pinBoost;
}

export function buildPriorityReport(state, now = new Date()) {
  const activeTopics = getActiveTopics(state.tier);
  const ratings = state.ratings || {};
  const pinned = state.pinned || {};

  const ratedItems = [];
  const unratedItems = [];
  const dueForReviewItems = [];
  const upcomingReviewItems = [];
  const improvedItems = [];
  let totalCheckIns = 0;

  for (const topic of activeTopics) {
    const rating = ratings[topic.id];
    const isPinned = !!pinned[topic.id];
    if (rating === 0 || rating === 1 || rating === 2 || rating === 3) {
      const review = getTopicReviewMeta(topic.id, state, now);
      const score = computeTopicPriority(topic, rating, isPinned, review.isDueForReview);
      const item = {
        topic,
        rating,
        isPinned,
        score,
        band: PRIORITY_BANDS[rating],
        review
      };
      ratedItems.push(item);
      totalCheckIns += review.reviewCount;

      if (review.isDueForReview) {
        dueForReviewItems.push(item);
      } else {
        upcomingReviewItems.push(item);
      }

      if (review.delta > 0) {
        improvedItems.push(item);
      }
    } else {
      unratedItems.push(topic);
    }
  }

  // Sort priority queue: tutor-pinned first, then urgency score desc, then spec code asc
  ratedItems.sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return a.topic.id.localeCompare(b.topic.id, undefined, { numeric: true });
  });

  // Sort due reviews: most overdue first, then lowest confidence first
  dueForReviewItems.sort((a, b) => {
    if (b.review.daysSinceRated !== a.review.daysSinceRated) {
      return b.review.daysSinceRated - a.review.daysSinceRated;
    }
    return a.rating - b.rating;
  });

  // Sort upcoming reviews: soonest due first
  upcomingReviewItems.sort((a, b) => a.review.daysUntilReview - b.review.daysUntilReview);

  // Recent activity sorted by most recently clicked date first
  const recentActivity = [...ratedItems].sort((a, b) => {
    const tA = a.review.lastRatedAt ? a.review.lastRatedAt.getTime() : 0;
    const tB = b.review.lastRatedAt ? b.review.lastRatedAt.getTime() : 0;
    return tB - tA;
  });

  // Subject summaries
  const subjectStats = {};
  for (const subjId of ['biology', 'chemistry', 'physics']) {
    const subjTopics = activeTopics.filter(t => t.subject === subjId);
    const counts = { 0: 0, 1: 0, 2: 0, 3: 0, unrated: 0 };
    let sum = 0;
    let ratedCount = 0;
    let dueCount = 0;

    for (const t of subjTopics) {
      const r = ratings[t.id];
      if (r === 0 || r === 1 || r === 2 || r === 3) {
        counts[r]++;
        sum += r;
        ratedCount++;
        const meta = getTopicReviewMeta(t.id, state, now);
        if (meta.isDueForReview) dueCount++;
      } else {
        counts.unrated++;
      }
    }

    const avg = ratedCount > 0 ? sum / ratedCount : null;
    const readinessPct = ratedCount > 0 ? Math.round((sum / (ratedCount * 3)) * 100) : 0;

    subjectStats[subjId] = {
      subject: SCIENCE_SUBJECTS[subjId],
      total: subjTopics.length,
      ratedCount,
      counts,
      avg,
      readinessPct,
      urgentCount: counts[0] + counts[1],
      dueCount
    };
  }

  // Unit breakdown sorted weakest first (for Tutor At-a-Glance)
  const activeUnits = getActiveUnits(state.tier);
  const unitStats = activeUnits.map(unit => {
    const counts = { 0: 0, 1: 0, 2: 0, 3: 0, unrated: 0 };
    let sum = 0;
    let ratedCount = 0;
    let dueCount = 0;
    for (const t of unit.topics) {
      const r = ratings[t.id];
      if (r === 0 || r === 1 || r === 2 || r === 3) {
        counts[r]++;
        sum += r;
        ratedCount++;
        if (getTopicReviewMeta(t.id, state, now).isDueForReview) dueCount++;
      } else {
        counts.unrated++;
      }
    }
    const avg = ratedCount > 0 ? sum / ratedCount : null;
    return {
      unit,
      total: unit.topics.length,
      ratedCount,
      counts,
      avg,
      urgentCount: counts[0] + counts[1],
      dueCount
    };
  });

  const weakestUnits = [...unitStats]
    .filter(u => u.ratedCount > 0)
    .sort((a, b) => {
      if (a.avg !== b.avg) return a.avg - b.avg;
      return b.urgentCount - a.urgentCount;
    });

  // Overall stats
  const totalTopics = activeTopics.length;
  const totalRated = ratedItems.length;
  const totalStars = ratedItems.reduce((acc, item) => acc + item.rating, 0);
  const overallAvg = totalRated > 0 ? totalStars / totalRated : null;
  const overallReadinessPct = totalRated > 0 ? Math.round((totalStars / (totalRated * 3)) * 100) : 0;

  return {
    totalTopics,
    totalRated,
    unratedCount: unratedItems.length,
    overallAvg,
    overallReadinessPct,
    criticalCount: ratedItems.filter(i => i.rating === 0).length,
    highCount: ratedItems.filter(i => i.rating === 1).length,
    mediumCount: ratedItems.filter(i => i.rating === 2).length,
    confidentCount: ratedItems.filter(i => i.rating === 3).length,
    dueCount: dueForReviewItems.length,
    improvedCount: improvedItems.length,
    totalCheckIns,
    nextUpcomingReviewDate: upcomingReviewItems.length ? upcomingReviewItems[0].review.nextReviewDate : null,
    ratedItems,
    unratedItems,
    dueForReviewItems,
    upcomingReviewItems,
    improvedItems,
    recentActivity,
    subjectStats,
    unitStats,
    weakestUnits
  };
}

export function getDaysUntil(dateStr) {
  const target = new Date(dateStr + 'T09:00:00');
  const now = new Date();
  const diffMs = target.getTime() - now.getTime();
  return Math.ceil(diffMs / MS_PER_DAY);
}
