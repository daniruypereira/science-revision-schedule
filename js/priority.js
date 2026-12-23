// Priority Calculation & Tutor At-a-Glance Analytics Engine
import { SCIENCE_SUBJECTS, SYLLABUS_UNITS, ALL_TOPICS } from './syllabus.js';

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

/**
 * Calculates a transparent numeric urgency score (0..120+) for every rated topic:
 * - Confidence rating drives the primary tier:
 *     0 stars = 100 base points (Critical)
 *     1 star  = 70 base points  (High)
 *     2 stars = 40 base points  (Medium)
 *     3 stars = 10 base points  (Maintain)
 * - Paper 1 exams come first in May 2027 (+12 pts)
 * - Subject exam proximity order: Biology 11 May (+4), Chemistry 17 May (+2), Physics 25 May (+0)
 * - Required Practical included (+6 pts — high exam mark value)
 * - Pinned by Tutor or Student (+20 pts)
 */
export function computeTopicPriority(topic, rating, isPinned = false) {
  const baseByStar = { 0: 100, 1: 70, 2: 40, 3: 10 };
  const base = baseByStar[rating] ?? 0;
  const paperBoost = topic.paper === 1 ? 12 : 0;
  const subjMeta = SCIENCE_SUBJECTS[topic.subject];
  const examOrderBoost = subjMeta ? (4 - subjMeta.examOrder) * 2 : 0; // Bio +6, Chem +4, Phys +2
  const rpBoost = topic.practicals && topic.practicals.length > 0 ? 6 : 0;
  const pinBoost = isPinned ? 20 : 0;

  return base + paperBoost + examOrderBoost + rpBoost + pinBoost;
}

export function buildPriorityReport(state) {
  const activeTopics = getActiveTopics(state.tier);
  const ratings = state.ratings || {};
  const pinned = state.pinned || {};

  const ratedItems = [];
  const unratedItems = [];

  for (const topic of activeTopics) {
    const rating = ratings[topic.id];
    const isPinned = !!pinned[topic.id];
    if (rating === 0 || rating === 1 || rating === 2 || rating === 3) {
      const score = computeTopicPriority(topic, rating, isPinned);
      ratedItems.push({
        topic,
        rating,
        isPinned,
        score,
        band: PRIORITY_BANDS[rating]
      });
    } else {
      unratedItems.push(topic);
    }
  }

  // Sort strictly by: tutor-pinned first, then priority score desc, then spec code asc
  ratedItems.sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return a.topic.id.localeCompare(b.topic.id, undefined, { numeric: true });
  });

  // Subject summaries
  const subjectStats = {};
  for (const subjId of ['biology', 'chemistry', 'physics']) {
    const subjTopics = activeTopics.filter(t => t.subject === subjId);
    const counts = { 0: 0, 1: 0, 2: 0, 3: 0, unrated: 0 };
    let sum = 0;
    let ratedCount = 0;

    for (const t of subjTopics) {
      const r = ratings[t.id];
      if (r === 0 || r === 1 || r === 2 || r === 3) {
        counts[r]++;
        sum += r;
        ratedCount++;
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
      urgentCount: counts[0] + counts[1]
    };
  }

  // Unit breakdown sorted weakest first (for Tutor At-a-Glance heatmap)
  const activeUnits = getActiveUnits(state.tier);
  const unitStats = activeUnits.map(unit => {
    const counts = { 0: 0, 1: 0, 2: 0, 3: 0, unrated: 0 };
    let sum = 0;
    let ratedCount = 0;
    for (const t of unit.topics) {
      const r = ratings[t.id];
      if (r === 0 || r === 1 || r === 2 || r === 3) {
        counts[r]++;
        sum += r;
        ratedCount++;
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
      urgentCount: counts[0] + counts[1]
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
    ratedItems,
    unratedItems,
    subjectStats,
    unitStats,
    weakestUnits
  };
}

export function getDaysUntil(dateStr) {
  const target = new Date(dateStr + 'T09:00:00');
  const now = new Date();
  const diffMs = target.getTime() - now.getTime();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}
