// Persistent Storage, Auto-Save, Rating Date History & Tutor Share Link Encoding

const STORAGE_KEY = 'science_revision_schedule_v1';

export const DEFAULT_GCSE_SUBJECTS = [
  { id: 'biology', name: 'Biology', color: '#1E7A56', isScience: true },
  { id: 'chemistry', name: 'Chemistry', color: '#1C6CA8', isScience: true },
  { id: 'physics', name: 'Physics', color: '#C45D1E', isScience: true },
  { id: 'maths', name: 'Mathematics', color: '#4B55A2', isScience: false },
  { id: 'english-lang', name: 'English Language', color: '#8C3B5E', isScience: false },
  { id: 'english-lit', name: 'English Literature', color: '#6E4A8E', isScience: false }
];

export const SUGGESTED_GCSE_SUBJECTS = [
  { id: 'history', name: 'History', color: '#8F5B2B' },
  { id: 'geography', name: 'Geography', color: '#2F7D6D' },
  { id: 'french', name: 'French', color: '#395B8A' },
  { id: 'spanish', name: 'Spanish', color: '#B84B39' },
  { id: 'computer-science', name: 'Computer Science', color: '#385C6E' },
  { id: 'business', name: 'Business Studies', color: '#5A6738' },
  { id: 'religious-studies', name: 'Religious Studies', color: '#7A5478' },
  { id: 'art', name: 'Art & Design', color: '#B34D6E' },
  { id: 'pe', name: 'Physical Education', color: '#2D6E4E' },
  { id: 'dt', name: 'Design & Technology', color: '#6C5E4C' },
  { id: 'music', name: 'Music', color: '#5D4E8C' },
  { id: 'drama', name: 'Drama', color: '#9E4257' },
  { id: 'psychology', name: 'Psychology', color: '#3F6B8C' },
  { id: 'german', name: 'German', color: '#6B6235' }
];

export function createDefaultState() {
  return {
    version: 2,
    studentName: '',
    tier: 'higher', // 'higher' | 'foundation'
    ratings: {},       // { [topicId]: 0 | 1 | 2 | 3 }
    ratingHistory: {}, // { [topicId]: [ { rating: 0..3, date: ISOString }, ... ] }
    pinned: {},        // { [topicId]: true }
    notes: {},         // { [topicId]: string }
    gcseSubjects: DEFAULT_GCSE_SUBJECTS.map(s => ({ ...s })),
    timetable: {
      dayOff: null,          // null until chosen, then 'sat' | 'sun'
      pomodorosPerDay: 4,    // 2..8
      dinnerSlot: '18:30',   // '17:30' | '18:00' | '18:30' | '19:00' | 'none'
      slots: {},             // { [dayKey]: { [timeKey]: { subjectId, topicId?, customNote?, type: 'study'|'break' } } }
      completed: {}          // { [dayKey + '_' + timeKey]: true }
    },
    updatedAt: new Date().toISOString()
  };
}

function getLocalDayKey(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Records a student's confidence click with the exact timestamp.
 * - If the student already clicked this topic earlier TODAY, updates today's entry
 *   so accidental misclicks don't create noisy duplicate entries.
 * - If the last click was on a previous day, appends a new entry so progress over time
 *   (e.g., 1★ -> 3★) and 15-day self-assessments are cleanly tracked!
 */
export function recordTopicRating(state, topicId, rating, now = new Date()) {
  if (!state.ratings) state.ratings = {};
  if (!state.ratingHistory) state.ratingHistory = {};

  state.ratings[topicId] = rating;
  const iso = now.toISOString();
  const todayKey = getLocalDayKey(now);

  const hist = Array.isArray(state.ratingHistory[topicId]) ? state.ratingHistory[topicId] : [];
  if (hist.length > 0) {
    const last = hist[hist.length - 1];
    const lastDate = new Date(last.date);
    if (!Number.isNaN(lastDate.getTime()) && getLocalDayKey(lastDate) === todayKey) {
      last.rating = rating;
      last.date = iso;
      state.ratingHistory[topicId] = hist;
      return { isReassessment: hist.length > 1, prevRating: hist.length > 1 ? hist[hist.length - 2].rating : null };
    }
    const prevRating = last.rating;
    hist.push({ rating, date: iso });
    // Keep up to 24 historical assessments per topic
    if (hist.length > 24) hist.splice(0, hist.length - 24);
    state.ratingHistory[topicId] = hist;
    return { isReassessment: true, prevRating };
  }

  state.ratingHistory[topicId] = [{ rating, date: iso }];
  return { isReassessment: false, prevRating: null };
}

function normalizeRatingHistory(ratings, rawHistory, fallbackIso) {
  const history = {};
  const src = rawHistory && typeof rawHistory === 'object' ? rawHistory : {};
  for (const [tid, list] of Object.entries(src)) {
    if (Array.isArray(list) && list.length > 0) {
      const cleaned = list
        .filter(e => e && (e.rating === 0 || e.rating === 1 || e.rating === 2 || e.rating === 3) && e.date)
        .map(e => ({ rating: e.rating, date: e.date }));
      if (cleaned.length > 0) history[tid] = cleaned;
    }
  }
  // Backfill any existing rated topic that pre-dated history tracking
  const fb = fallbackIso || new Date().toISOString();
  for (const [tid, r] of Object.entries(ratings || {})) {
    if ((r === 0 || r === 1 || r === 2 || r === 3) && !history[tid]) {
      history[tid] = [{ rating: r, date: fb }];
    }
  }
  return history;
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    const base = createDefaultState();
    const ratings = parsed.ratings || {};
    const ratingHistory = normalizeRatingHistory(ratings, parsed.ratingHistory, parsed.updatedAt);
    return {
      ...base,
      ...parsed,
      ratings,
      ratingHistory,
      pinned: parsed.pinned || {},
      notes: parsed.notes || {},
      gcseSubjects: Array.isArray(parsed.gcseSubjects) && parsed.gcseSubjects.length
        ? parsed.gcseSubjects
        : base.gcseSubjects,
      timetable: {
        ...base.timetable,
        ...(parsed.timetable || {}),
        slots: (parsed.timetable && parsed.timetable.slots) || {},
        completed: (parsed.timetable && parsed.timetable.completed) || {}
      }
    };
  } catch (err) {
    console.warn('Could not load saved state:', err);
    return createDefaultState();
  }
}

export function saveState(state) {
  try {
    const toSave = {
      ...state,
      updatedAt: new Date().toISOString()
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
    return toSave.updatedAt;
  } catch (err) {
    console.error('Failed to save state to localStorage:', err);
    return null;
  }
}

// Compact UTF-8 safe base64url encoder for Share with Tutor links
function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64) {
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function encodeTutorShareUrl(state) {
  // Compact history: store [firstRating, firstDateYYYYMMDD, lastDateYYYYMMDD] per topic when available
  const compactHistory = {};
  for (const [tid, list] of Object.entries(state.ratingHistory || {})) {
    if (Array.isArray(list) && list.length > 0) {
      const first = list[0];
      const last = list[list.length - 1];
      compactHistory[tid] = [
        first.rating,
        String(first.date).slice(0, 10),
        String(last.date).slice(0, 10),
        list.length
      ];
    }
  }

  const payload = {
    v: 2,
    n: state.studentName || '',
    t: state.tier === 'foundation' ? 'f' : 'h',
    r: state.ratings || {},
    h: compactHistory,
    p: Object.keys(state.pinned || {}).filter(k => state.pinned[k]),
    s: (state.gcseSubjects || []).map(s => [s.id, s.name, s.color, s.isScience ? 1 : 0]),
    tt: {
      d: state.timetable.dayOff,
      ppd: state.timetable.pomodorosPerDay,
      din: state.timetable.dinnerSlot,
      sl: state.timetable.slots
    },
    u: state.updatedAt || new Date().toISOString()
  };
  const encoded = toBase64Url(JSON.stringify(payload));
  const baseUrl = window.location.origin + window.location.pathname;
  return `${baseUrl}#share=${encoded}`;
}

export function decodeTutorShareFromHash() {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#share=')) return null;
  try {
    const encoded = hash.slice('#share='.length);
    const payload = JSON.parse(fromBase64Url(encoded));
    const base = createDefaultState();
    const pinned = {};
    if (Array.isArray(payload.p)) {
      payload.p.forEach(k => { pinned[k] = true; });
    }
    const subjects = Array.isArray(payload.s) && payload.s.length
      ? payload.s.map(arr => ({ id: arr[0], name: arr[1], color: arr[2], isScience: !!arr[3] }))
      : base.gcseSubjects;

    const ratings = payload.r || {};
    const rawHistory = {};
    if (payload.h && typeof payload.h === 'object') {
      for (const [tid, arr] of Object.entries(payload.h)) {
        if (Array.isArray(arr) && arr.length >= 3) {
          const [firstR, firstD, lastD] = arr;
          const lastR = ratings[tid] ?? firstR;
          if (firstD === lastD && firstR === lastR) {
            rawHistory[tid] = [{ rating: lastR, date: `${lastD}T12:00:00.000Z` }];
          } else {
            rawHistory[tid] = [
              { rating: firstR, date: `${firstD}T12:00:00.000Z` },
              { rating: lastR, date: `${lastD}T12:00:00.000Z` }
            ];
          }
        }
      }
    }

    const ratingHistory = normalizeRatingHistory(ratings, rawHistory, payload.u);
    return {
      ...base,
      studentName: payload.n || 'Student Snapshot',
      tier: payload.t === 'f' ? 'foundation' : 'higher',
      ratings,
      ratingHistory,
      pinned,
      gcseSubjects: subjects,
      timetable: {
        ...base.timetable,
        dayOff: payload.tt ? payload.tt.d : null,
        pomodorosPerDay: payload.tt ? (payload.tt.ppd || 4) : 4,
        dinnerSlot: payload.tt ? (payload.tt.din || '18:30') : '18:30',
        slots: (payload.tt && payload.tt.sl) || {},
        completed: {}
      },
      updatedAt: payload.u || new Date().toISOString()
    };
  } catch (err) {
    console.warn('Invalid tutor share link:', err);
    return null;
  }
}

export function exportStateJson(state) {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = (state.studentName || 'student').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  a.href = url;
  a.download = `science-revision-schedule-${safeName}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
