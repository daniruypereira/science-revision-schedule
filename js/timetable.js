// Pomodoro 25-Min Revision Timetable Engine (17:00 – 22:00 Bedtime, Mandatory Sat/Sun Rest Day)
import { buildPriorityReport } from './priority.js';

export const DAYS_OF_WEEK = [
  { key: 'mon', label: 'Monday', short: 'Mon', isWeekend: false },
  { key: 'tue', label: 'Tuesday', short: 'Tue', isWeekend: false },
  { key: 'wed', label: 'Wednesday', short: 'Wed', isWeekend: false },
  { key: 'thu', label: 'Thursday', short: 'Thu', isWeekend: false },
  { key: 'fri', label: 'Friday', short: 'Fri', isWeekend: false },
  { key: 'sat', label: 'Saturday', short: 'Sat', isWeekend: true },
  { key: 'sun', label: 'Sunday', short: 'Sun', isWeekend: true }
];

// Ten authentic 25-min Pomodoro cycles (25m focus + 5m short break) from 5:00 PM to 10:00 PM bedtime
export const EVENING_SLOTS = [
  { time: '17:00', end: '17:25', label: '17:00 – 17:25', breakLabel: '5m break' },
  { time: '17:30', end: '17:55', label: '17:30 – 17:55', breakLabel: '5m break' },
  { time: '18:00', end: '18:25', label: '18:00 – 18:25', breakLabel: '5m break' },
  { time: '18:30', end: '18:55', label: '18:30 – 18:55', breakLabel: '5m break' },
  { time: '19:00', end: '19:25', label: '19:00 – 19:25', breakLabel: '5m break' },
  { time: '19:30', end: '19:55', label: '19:30 – 19:55', breakLabel: '5m break' },
  { time: '20:00', end: '20:25', label: '20:00 – 20:25', breakLabel: '5m break' },
  { time: '20:30', end: '20:55', label: '20:30 – 20:55', breakLabel: '5m break' },
  { time: '21:00', end: '21:25', label: '21:00 – 21:25', breakLabel: '5m break' },
  { time: '21:30', end: '21:55', label: '21:30 – 21:55', breakLabel: 'Bedtime 22:00' }
];

export const DINNER_OPTIONS = [
  { value: '18:00', label: '18:00 – 19:00 (2 slots)', blocked: ['18:00', '18:30'] },
  { value: '18:30', label: '18:30 – 19:30 (2 slots)', blocked: ['18:30', '19:00'] },
  { value: '19:00', label: '19:00 – 20:00 (2 slots)', blocked: ['19:00', '19:30'] },
  { value: '17:30', label: '17:30 – 18:30 (2 slots)', blocked: ['17:30', '18:00'] },
  { value: 'none',  label: 'No fixed dinner block',    blocked: [] }
];

const CUSTOM_COLOR_PALETTE = [
  '#3A6B8C', '#7D4F73', '#2E7A65', '#9C5B2D', '#515A99',
  '#8C3D4E', '#4F6E3B', '#6E5544', '#396E78', '#8A6728'
];

export function pickSubjectColor(existingCount) {
  return CUSTOM_COLOR_PALETTE[existingCount % CUSTOM_COLOR_PALETTE.length];
}

/**
 * Generates a balanced weekly Pomodoro timetable (17:00–22:00):
 * - Strictly blocks the mandatory rest day (Saturday OR Sunday).
 * - Blocks the chosen dinner break window on every study day.
 * - Guarantees EVERY GCSE subject gets slotted across the 6 study days.
 * - Gives extra Pomodoro weight to Science subjects that have urgent (0★/1★) topics,
 *   and attaches the highest-priority Science topics directly to Bio/Chem/Phys slots!
 */
export function generateSmartTimetable(state) {
  const dayOff = state.timetable.dayOff || 'sun';
  const pomodorosPerDay = Math.max(2, Math.min(8, Number(state.timetable.pomodorosPerDay) || 4));
  const dinnerValue = state.timetable.dinnerSlot || '18:30';
  const dinnerDef = DINNER_OPTIONS.find(d => d.value === dinnerValue) || DINNER_OPTIONS[1];
  const dinnerBlocked = new Set(dinnerDef.blocked);

  const subjects = state.gcseSubjects && state.gcseSubjects.length ? state.gcseSubjects : [];
  if (subjects.length === 0) return {};

  const report = buildPriorityReport(state);

  // Build priority queues for each Science subject (0★ & 1★ first, then 2★, then unrated)
  const scienceTopicQueues = { biology: [], chemistry: [], physics: [] };
  for (const item of report.ratedItems) {
    if (item.rating <= 2) {
      scienceTopicQueues[item.topic.subject].push(item.topic);
    }
  }
  for (const t of report.unratedItems) {
    scienceTopicQueues[t.subject].push(t);
  }
  // Fallback to 3★ topics if everything is rated 3★
  for (const item of report.ratedItems) {
    if (item.rating === 3) {
      scienceTopicQueues[item.topic.subject].push(item.topic);
    }
  }
  const queueCursor = { biology: 0, chemistry: 0, physics: 0 };

  const studyDays = DAYS_OF_WEEK.filter(d => d.key !== dayOff);
  const availableTimesPerDay = EVENING_SLOTS
    .map(s => s.time)
    .filter(t => !dinnerBlocked.has(t));

  // Pick realistic slot times for each day up to pomodorosPerDay, finishing well before 22:00 when possible
  const chosenTimes = availableTimesPerDay.slice(0, pomodorosPerDay);
  const totalSlots = studyDays.length * chosenTimes.length;

  // Build weighted subject rotation ensuring EVERY GCSE subject appears at least once
  // (and Science subjects with more 0★/1★ topics get proportionate extra slots)
  const weights = subjects.map(subj => {
    let w = 1;
    if (subj.isScience && report.subjectStats[subj.id]) {
      const urgent = report.subjectStats[subj.id].urgentCount;
      w = urgent >= 10 ? 2.2 : urgent >= 4 ? 1.7 : urgent >= 1 ? 1.4 : 1.15;
    }
    return { subj, weight: w };
  });

  // Allocate exact integer slot counts summing to totalSlots
  const counts = new Map();
  subjects.forEach(s => counts.set(s.id, totalSlots >= subjects.length ? 1 : 0));
  let assigned = Array.from(counts.values()).reduce((a, b) => a + b, 0);

  if (totalSlots < subjects.length) {
    // Edge case: fewer total slots than subjects — pick highest-weight subjects first
    const sorted = [...weights].sort((a, b) => b.weight - a.weight);
    for (let i = 0; i < totalSlots; i++) {
      counts.set(sorted[i].subj.id, 1);
    }
  } else {
    const remaining = totalSlots - assigned;
    const totalWeight = weights.reduce((acc, item) => acc + item.weight, 0);
    const remainders = [];
    let added = 0;
    for (const item of weights) {
      const exact = (item.weight / totalWeight) * remaining;
      const whole = Math.floor(exact);
      counts.set(item.subj.id, counts.get(item.subj.id) + whole);
      added += whole;
      remainders.push({ id: item.subj.id, frac: exact - whole, weight: item.weight });
    }
    remainders.sort((a, b) => b.frac - a.frac || b.weight - a.weight);
    for (let i = 0; i < remaining - added; i++) {
      const id = remainders[i % remainders.length].id;
      counts.set(id, counts.get(id) + 1);
    }
  }

  // Spread subjects smoothly so the same subject doesn't repeat back-to-back on the same evening
  const pool = [];
  const workingCounts = new Map(counts);
  let lastPickedId = null;
  while (pool.length < totalSlots) {
    const candidates = subjects
      .filter(s => (workingCounts.get(s.id) || 0) > 0)
      .sort((a, b) => {
        const aSame = a.id === lastPickedId ? 1 : 0;
        const bSame = b.id === lastPickedId ? 1 : 0;
        if (aSame !== bSame) return aSame - bSame;
        return (workingCounts.get(b.id) || 0) - (workingCounts.get(a.id) || 0);
      });
    if (!candidates.length) break;
    const chosen = candidates[0];
    pool.push(chosen);
    workingCounts.set(chosen.id, workingCounts.get(chosen.id) - 1);
    lastPickedId = chosen.id;
  }

  // Fill schedule day by day
  const slots = {};
  for (const day of DAYS_OF_WEEK) {
    slots[day.key] = {};
    if (day.key === dayOff) continue;

    // Insert dinner break slots
    for (const t of dinnerDef.blocked) {
      slots[day.key][t] = {
        type: 'break',
        label: 'Dinner & Rest'
      };
    }
  }

  let poolIdx = 0;
  for (const day of studyDays) {
    for (const time of chosenTimes) {
      const subj = pool[poolIdx++];
      if (!subj) break;
      const entry = {
        type: 'study',
        subjectId: subj.id
      };
      if (subj.isScience && scienceTopicQueues[subj.id] && scienceTopicQueues[subj.id].length > 0) {
        const q = scienceTopicQueues[subj.id];
        const topic = q[queueCursor[subj.id] % q.length];
        queueCursor[subj.id]++;
        entry.topicId = topic.id;
        entry.topicTitle = `${topic.id} ${topic.title}`;
      }
      slots[day.key][time] = entry;
    }
  }

  return slots;
}

export function getWeeklyTimetableStats(state) {
  const dayOff = state.timetable.dayOff;
  const slots = state.timetable.slots || {};
  const completed = state.timetable.completed || {};
  const subjectCounts = {};
  let totalSessions = 0;
  let completedSessions = 0;

  for (const day of DAYS_OF_WEEK) {
    if (day.key === dayOff) continue;
    const daySlots = slots[day.key] || {};
    for (const [time, entry] of Object.entries(daySlots)) {
      if (entry && entry.type === 'study' && entry.subjectId) {
        totalSessions++;
        subjectCounts[entry.subjectId] = (subjectCounts[entry.subjectId] || 0) + 1;
        if (completed[`${day.key}_${time}`]) {
          completedSessions++;
        }
      }
    }
  }

  const missingSubjects = (state.gcseSubjects || []).filter(s => !subjectCounts[s.id]);

  return {
    totalSessions,
    completedSessions,
    totalMinutes: totalSessions * 25,
    subjectCounts,
    missingSubjects
  };
}
