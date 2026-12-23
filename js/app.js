// Science Revision Schedule — Main Application Controller
import { SCIENCE_SUBJECTS, ALL_TOPICS } from './syllabus.js';
import {
  SUGGESTED_GCSE_SUBJECTS,
  loadState,
  saveState,
  encodeTutorShareUrl,
  decodeTutorShareFromHash,
  exportStateJson
} from './storage.js';
import {
  getActiveTopics,
  getActiveUnits,
  buildPriorityReport,
  getDaysUntil
} from './priority.js';
import {
  DAYS_OF_WEEK,
  EVENING_SLOTS,
  pickSubjectColor,
  generateSmartTimetable,
  getWeeklyTimetableStats
} from './timetable.js';

// ============================================================================
// Application State & UI Filter State
// ============================================================================
let state = loadState();
let isTutorSnapshotMode = false;
let personalBackupState = null;

const ui = {
  activeView: 'checklist', // 'checklist' | 'priorities' | 'timetable'
  subjectFilter: 'all',
  paperFilter: 'all',
  ratingFilter: 'all',
  rpOnly: false,
  searchQuery: '',
  collapsedUnits: new Set(),
  prioritySubjectFilter: 'all',
  priorityBandFilter: 'needs-work',
  mobileDayKey: getTodayDayKey(),
  editingSlot: null // { dayKey, time }
};

// Pomodoro Timer State
const timer = {
  mode: 'focus', // 'focus' (25m) | 'break' (5m)
  totalSeconds: 25 * 60,
  remainingSeconds: 25 * 60,
  running: false,
  intervalId: null,
  slotKey: null, // `${dayKey}_${time}`
  label: ''
};

function getTodayDayKey() {
  const map = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  return map[new Date().getDay()] || 'mon';
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================================
// Toast & Save Status
// ============================================================================
let toastTimeout = null;
function showToast(message) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    el.classList.add('hidden');
  }, 2600);
}

let saveFlashTimeout = null;
function persistAndRender(options = { renderAll: true }) {
  if (!isTutorSnapshotMode) {
    saveState(state);
    const indText = document.getElementById('save-indicator-text');
    if (indText) {
      indText.textContent = 'Saving…';
      clearTimeout(saveFlashTimeout);
      saveFlashTimeout = setTimeout(() => {
        indText.textContent = 'Saved';
      }, 320);
    }
  }
  if (options.renderAll) {
    renderApp();
  }
}

// ============================================================================
// Initialization & Share-Link Detection
// ============================================================================
function init() {
  const sharedState = decodeTutorShareFromHash();
  if (sharedState) {
    personalBackupState = state;
    state = sharedState;
    isTutorSnapshotMode = true;
    ui.activeView = 'priorities'; // Open directly on Tutor / Priorities view!
    const banner = document.getElementById('tutor-snapshot-banner');
    const details = document.getElementById('snapshot-banner-details');
    banner.classList.remove('hidden');
    const dateLabel = sharedState.updatedAt
      ? new Date(sharedState.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
      : '';
    details.textContent = `${sharedState.studentName || 'Student'} · ${sharedState.tier === 'foundation' ? 'Foundation' : 'Higher'} Tier${dateLabel ? ` · Snapshot from ${dateLabel}` : ''}`;
  }

  bindStaticEvents();
  syncHeaderControls();
  renderApp();
}

function syncHeaderControls() {
  const nameInput = document.getElementById('input-student-name');
  if (nameInput && nameInput.value !== (state.studentName || '')) {
    nameInput.value = state.studentName || '';
  }
  document.querySelectorAll('.tier-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tier === state.tier);
  });
}

function setActiveView(viewName) {
  ui.activeView = viewName;
  document.querySelectorAll('.view-section').forEach(sec => {
    sec.classList.toggle('active', sec.id === `view-${viewName}`);
  });
  document.querySelectorAll('.nav-tab, .mobile-nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  renderActiveView();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderApp() {
  syncHeaderControls();
  updateUrgentBadges();
  renderActiveView();
}

function renderActiveView() {
  if (ui.activeView === 'checklist') {
    renderExamStrip();
    renderChecklist();
  } else if (ui.activeView === 'priorities') {
    renderPrioritiesView();
  } else if (ui.activeView === 'timetable') {
    renderTimetableView();
  }
}

function updateUrgentBadges() {
  const report = buildPriorityReport(state);
  const urgent = report.criticalCount + report.highCount;
  const navBadge = document.getElementById('nav-urgent-count');
  const mobileDot = document.getElementById('mobile-urgent-dot');
  if (navBadge) {
    navBadge.textContent = String(urgent);
    navBadge.classList.toggle('hidden', urgent === 0);
  }
  if (mobileDot) {
    mobileDot.classList.toggle('hidden', urgent === 0);
  }
}

// ============================================================================
// Reusable 0–3 Star Confidence Control Markup
// ============================================================================
const STAR_SVG = `<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;

function ratingLabelText(rating) {
  if (rating === 0) return 'Not confident';
  if (rating === 1) return 'Needs work';
  if (rating === 2) return 'Getting there';
  if (rating === 3) return 'Very confident';
  return 'Unrated';
}

function renderStarControl(topicId, currentRating) {
  const isRated = currentRating === 0 || currentRating === 1 || currentRating === 2 || currentRating === 3;
  const stateClass = isRated ? `state-${currentRating}` : 'state-unrated';

  let starsHtml = '';
  for (let s = 1; s <= 3; s++) {
    const filled = isRated && currentRating >= s;
    starsHtml += `
      <button type="button"
        class="star-btn ${filled ? 'filled' : ''}"
        data-rate-topic="${escapeHtml(topicId)}"
        data-rate-value="${s}"
        aria-label="Rate ${s} star${s > 1 ? 's' : ''} (${ratingLabelText(s)})"
        aria-pressed="${currentRating === s ? 'true' : 'false'}"
        title="${s}★ — ${ratingLabelText(s)}">
        ${STAR_SVG}
      </button>`;
  }

  return `
    <div class="star-rating-control" role="group" aria-label="Confidence rating for ${escapeHtml(topicId)}">
      <button type="button"
        class="zero-star-btn ${currentRating === 0 ? 'selected' : ''}"
        data-rate-topic="${escapeHtml(topicId)}"
        data-rate-value="0"
        aria-label="Rate 0 stars (Not confident at all)"
        aria-pressed="${currentRating === 0 ? 'true' : 'false'}"
        title="0★ — Not confident at all">0★</button>
      <div class="stars-group">${starsHtml}</div>
      <span class="rating-state-pill ${stateClass}">${ratingLabelText(currentRating)}</span>
    </div>
  `;
}

// ============================================================================
// VIEW 1: SCIENCE REVISION CHECKLIST
// ============================================================================
function renderExamStrip() {
  const container = document.getElementById('exam-strip');
  if (!container) return;
  const tierSuffix = state.tier === 'foundation' ? 'F' : 'H';

  const cards = ['biology', 'chemistry', 'physics'].map(subjId => {
    const meta = SCIENCE_SUBJECTS[subjId];
    const days = getDaysUntil(meta.paper1Date);
    const countdownLabel = days > 0 ? `${days}` : days === 0 ? 'Today' : 'Done';
    const subLabel = days > 0 ? 'days left' : 'June 2027';
    return `
      <div class="exam-card subj-${subjId}">
        <div class="exam-meta">
          <div class="exam-title">
            <span>${meta.name} Paper 1</span>
            <span class="exam-code">${meta.paper1Code}${tierSuffix}</span>
          </div>
          <div class="exam-date">${meta.paper1Label}</div>
        </div>
        <div class="exam-countdown">
          <span class="exam-days">${countdownLabel}</span>
          <span class="exam-days-label">${subLabel}</span>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = cards;
}

function renderChecklist() {
  const activeTopics = getActiveTopics(state.tier);
  const ratedCount = activeTopics.filter(t => {
    const r = state.ratings[t.id];
    return r === 0 || r === 1 || r === 2 || r === 3;
  }).length;
  const pct = activeTopics.length ? Math.round((ratedCount / activeTopics.length) * 100) : 0;

  const metaEl = document.getElementById('checklist-progress-meta');
  const fillEl = document.getElementById('checklist-progress-fill');
  if (metaEl) metaEl.textContent = `${ratedCount} / ${activeTopics.length} topics rated (${pct}%)`;
  if (fillEl) fillEl.style.width = `${pct}%`;

  const units = getActiveUnits(state.tier);
  const q = ui.searchQuery.trim().toLowerCase();

  const filteredUnits = units
    .filter(u => ui.subjectFilter === 'all' || u.subject === ui.subjectFilter)
    .filter(u => ui.paperFilter === 'all' || String(u.paper) === ui.paperFilter)
    .map(u => {
      const topics = u.topics.filter(t => {
        if (ui.rpOnly && (!t.practicals || t.practicals.length === 0)) return false;

        const r = state.ratings[t.id];
        const isRated = r === 0 || r === 1 || r === 2 || r === 3;
        if (ui.ratingFilter === 'unrated' && isRated) return false;
        if (['0', '1', '2', '3'].includes(ui.ratingFilter) && String(r) !== ui.ratingFilter) return false;

        if (q) {
          const hay = `${t.id} ${t.title} ${t.section} ${u.title} ${(t.practicals || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      return { ...u, topics };
    })
    .filter(u => u.topics.length > 0);

  const container = document.getElementById('checklist-container');
  if (!container) return;

  if (filteredUnits.length === 0) {
    container.innerHTML = `
      <div class="unit-card empty-state">
        <h4>No syllabus topics match these filters</h4>
        <p>Try clearing the search box or resetting your Paper / Confidence filters to view all AQA 8464 topics.</p>
        <button id="btn-reset-checklist-filters" class="btn btn-outline btn-sm" type="button">Reset Filters</button>
      </div>
    `;
    return;
  }

  // Update expand/collapse button label
  const expandBtn = document.getElementById('btn-toggle-expand-all');
  if (expandBtn) {
    const allCollapsed = filteredUnits.every(u => ui.collapsedUnits.has(u.id));
    expandBtn.textContent = allCollapsed ? 'Expand All' : 'Collapse All';
  }

  const chevronSvg = `<svg class="unit-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`;

  container.innerHTML = filteredUnits.map(unit => {
    const isCollapsed = ui.collapsedUnits.has(unit.id);
    const subjMeta = SCIENCE_SUBJECTS[unit.subject];

    let sum = 0;
    let unitRated = 0;
    let urgent = 0;
    for (const t of unit.topics) {
      const r = state.ratings[t.id];
      if (r === 0 || r === 1 || r === 2 || r === 3) {
        sum += r;
        unitRated++;
        if (r <= 1) urgent++;
      }
    }
    const avgText = unitRated > 0 ? `${(sum / unitRated).toFixed(1)}★ avg` : 'Not rated';

    // Group topics under their AQA subsection heading
    let lastSection = null;
    const rowsHtml = unit.topics.map(t => {
      let sectionBanner = '';
      if (t.section && t.section !== unit.title && t.section !== lastSection) {
        lastSection = t.section;
        sectionBanner = `<div class="section-subhead">${escapeHtml(t.section)}</div>`;
      }
      const tags = [];
      if (t.htOnly) tags.push(`<span class="tag tag-ht">HT only</span>`);
      if (t.practicals && t.practicals.length) {
        t.practicals.forEach(rp => {
          tags.push(`<span class="tag tag-rp">${escapeHtml(rp)}</span>`);
        });
      }

      return `
        ${sectionBanner}
        <div class="topic-row" data-topic-id="${escapeHtml(t.id)}">
          <div class="topic-info">
            <span class="topic-code">${escapeHtml(t.id)}</span>
            <div class="topic-text">
              <div class="topic-name">${escapeHtml(t.title)}</div>
              ${tags.length ? `<div class="topic-tags">${tags.join('')}</div>` : ''}
            </div>
          </div>
          ${renderStarControl(t.id, state.ratings[t.id])}
        </div>
      `;
    }).join('');

    return `
      <article class="unit-card subj-${unit.subject} ${isCollapsed ? 'collapsed' : ''}" data-unit-id="${escapeHtml(unit.id)}">
        <button class="unit-header" type="button" data-toggle-unit="${escapeHtml(unit.id)}" aria-expanded="${!isCollapsed}">
          <div class="unit-header-left">
            <span class="unit-code-badge">${escapeHtml(unit.id)}</span>
            <div class="unit-title-wrap">
              <div class="unit-title">${escapeHtml(unit.title)}</div>
              <div class="unit-meta-line">
                <span>${subjMeta.name}</span>
                <span>·</span>
                <span>Paper ${unit.paper}</span>
                <span>·</span>
                <span>${unitRated}/${unit.topics.length} rated${urgent ? ` · ${urgent} urgent` : ''}</span>
              </div>
            </div>
          </div>
          <div class="unit-header-right">
            <span class="unit-avg-chip">${avgText}</span>
            ${chevronSvg}
          </div>
        </button>
        <div class="unit-topics">${rowsHtml}</div>
      </article>
    `;
  }).join('');
}

// ============================================================================
// VIEW 2: REVISION PRIORITIES & TUTOR AT-A-GLANCE
// ============================================================================
function renderPrioritiesView() {
  const report = buildPriorityReport(state);

  // 1. Subject Readiness Cards
  const subjectGrid = document.getElementById('tutor-subject-grid');
  if (subjectGrid) {
    subjectGrid.innerHTML = ['biology', 'chemistry', 'physics'].map(subjId => {
      const s = report.subjectStats[subjId];
      const avgLabel = s.avg !== null ? `${s.avg.toFixed(2)}★ / 3.0` : 'Not rated yet';
      return `
        <div class="readiness-card subj-${subjId}">
          <div class="readiness-top">
            <span class="readiness-name">${s.subject.name}</span>
            <span class="readiness-avg">${avgLabel}</span>
          </div>
          <div class="readiness-bar" aria-hidden="true">
            <div class="readiness-bar-fill" style="width: ${s.readinessPct}%"></div>
          </div>
          <div class="readiness-counts">
            <span>${s.ratedCount}/${s.total} rated</span>
            <div>
              <span class="count-pill dot-0">${s.counts[0]}× 0★</span>
              <span class="count-pill dot-1">${s.counts[1]}× 1★</span>
              <span class="count-pill dot-2">${s.counts[2]}× 2★</span>
              <span class="count-pill dot-3">${s.counts[3]}× 3★</span>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  // 2. Unrated Topics Callout
  const callout = document.getElementById('unrated-callout');
  if (callout) {
    if (report.unratedCount > 0) {
      callout.classList.remove('hidden');
      callout.innerHTML = `
        <span><strong>${report.unratedCount}</strong> syllabus topic${report.unratedCount === 1 ? '' : 's'} still need a confidence rating before your priority list is complete.</span>
        <button id="btn-jump-unrated" class="btn btn-outline btn-sm" type="button">Rate Unrated Topics</button>
      `;
    } else {
      callout.classList.add('hidden');
    }
  }

  // 3. Ranked Priority Queue
  const listContainer = document.getElementById('priority-list-container');
  if (listContainer) {
    const filtered = report.ratedItems.filter(item => {
      if (ui.prioritySubjectFilter !== 'all' && item.topic.subject !== ui.prioritySubjectFilter) return false;
      if (ui.priorityBandFilter === 'needs-work') return item.rating <= 1 || item.isPinned;
      if (['0', '1', '2', '3'].includes(ui.priorityBandFilter)) return String(item.rating) === ui.priorityBandFilter;
      return true;
    });

    if (report.totalRated === 0) {
      listContainer.innerHTML = `
        <div class="empty-state">
          <h4>No topics rated yet</h4>
          <p>Head to the Science Checklist and rate your confidence from <strong>0★ (Not confident)</strong> to <strong>3★ (Very confident)</strong>. Your tutor priority queue will calculate automatically.</p>
          <button id="btn-go-checklist" class="btn btn-primary btn-sm" type="button">Open Revision Checklist</button>
        </div>
      `;
    } else if (filtered.length === 0) {
      listContainer.innerHTML = `
        <div class="empty-state">
          <h4>No topics in this priority filter</h4>
          <p>${ui.priorityBandFilter === 'needs-work'
            ? 'Great work — no 0★ or 1★ urgent topics found for this selection. Switch the filter to "All Rated Topics" to review 2★ and 3★ topics.'
            : 'Try selecting another subject or priority band.'}</p>
        </div>
      `;
    } else {
      const pinSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/></svg>`;

      listContainer.innerHTML = filtered.map((item, idx) => {
        const t = item.topic;
        const subjMeta = SCIENCE_SUBJECTS[t.subject];
        return `
          <div class="priority-item">
            <div class="priority-left">
              <span class="priority-rank">#${idx + 1}</span>
              <div class="topic-text">
                <div class="topic-name">
                  <span class="topic-code" style="min-width:auto;margin-right:6px;">${escapeHtml(t.id)}</span>
                  ${escapeHtml(t.title)}
                </div>
                <div class="topic-tags">
                  <span class="priority-band-badge ${item.band.badgeClass}">${item.band.shortLabel}</span>
                  <span class="tag tag-subj-${t.subject}">${subjMeta.name}</span>
                  <span class="tag tag-paper">Paper ${t.paper}</span>
                  ${t.htOnly ? '<span class="tag tag-ht">HT</span>' : ''}
                  ${t.practicals && t.practicals.length ? `<span class="tag tag-rp">${escapeHtml(t.practicals[0])}</span>` : ''}
                  ${item.isPinned ? '<span class="tag" style="background:hsl(23,78%,94%);color:var(--phys);">Tutor Pinned</span>' : ''}
                </div>
              </div>
            </div>
            <div class="priority-right">
              ${renderStarControl(t.id, item.rating)}
              <button type="button"
                class="pin-btn ${item.isPinned ? 'pinned' : ''}"
                data-pin-topic="${escapeHtml(t.id)}"
                title="${item.isPinned ? 'Unpin from top of tutor list' : 'Pin topic to top of priority list'}"
                aria-label="${item.isPinned ? 'Unpin topic' : 'Pin topic to top'}"
                aria-pressed="${item.isPinned ? 'true' : 'false'}">
                ${pinSvg}
              </button>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // 4. Weakest Units Sidebar (Tutor Glance)
  const weakContainer = document.getElementById('weakest-units-container');
  if (weakContainer) {
    if (report.weakestUnits.length === 0) {
      weakContainer.innerHTML = `
        <div class="empty-state">
          <p>Rate topics in the Checklist to see a chapter-by-chapter confidence breakdown ranked weakest first.</p>
        </div>
      `;
    } else {
      weakContainer.innerHTML = report.weakestUnits.map(u => {
        const pct = Math.round((u.avg / 3) * 100);
        const barColor = u.avg < 1 ? 'var(--band-0)' : u.avg < 1.8 ? 'var(--band-1)' : u.avg < 2.5 ? 'var(--band-2)' : 'var(--band-3)';
        return `
          <div class="weak-unit-row">
            <div class="weak-unit-top">
              <span class="weak-unit-name">${escapeHtml(u.unit.id)} ${escapeHtml(u.unit.title)}</span>
              <span class="weak-unit-score" style="color:${barColor}">${u.avg.toFixed(1)}★</span>
            </div>
            <div class="weak-unit-bar">
              <div class="weak-unit-bar-fill" style="width:${pct}%;background:${barColor}"></div>
            </div>
            <div class="weak-unit-meta">
              <span>${SCIENCE_SUBJECTS[u.unit.subject].name} · Paper ${u.unit.paper}</span>
              <span>${u.counts[0]} critical · ${u.counts[1]} high · ${u.ratedCount}/${u.total} rated</span>
            </div>
          </div>
        `;
      }).join('');
    }
  }
}

// ============================================================================
// VIEW 3: POMODORO REVISION TIMETABLE
// ============================================================================
function renderTimetableView() {
  const gate = document.getElementById('day-off-gate');
  const workspace = document.getElementById('timetable-workspace');

  if (!state.timetable.dayOff) {
    gate.classList.remove('hidden');
    workspace.classList.add('hidden');
    return;
  }

  gate.classList.add('hidden');
  workspace.classList.remove('hidden');

  // Sync control values
  document.getElementById('btn-dayoff-sat').classList.toggle('active', state.timetable.dayOff === 'sat');
  document.getElementById('btn-dayoff-sun').classList.toggle('active', state.timetable.dayOff === 'sun');
  document.getElementById('select-pomodoros-per-day').value = String(state.timetable.pomodorosPerDay || 4);
  document.getElementById('select-dinner-slot').value = state.timetable.dinnerSlot || '18:30';

  const stats = getWeeklyTimetableStats(state);
  const summaryEl = document.getElementById('tt-weekly-summary');
  if (summaryEl) {
    const hrs = Math.floor(stats.totalMinutes / 60);
    const mins = stats.totalMinutes % 60;
    const durStr = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
    summaryEl.textContent = `${stats.completedSessions}/${stats.totalSessions} Pomodoros done · ${durStr}/wk`;
  }

  // Render GCSE Subject Coverage Bar
  const covBar = document.getElementById('gcse-coverage-bar');
  if (covBar) {
    covBar.innerHTML = state.gcseSubjects.map(subj => {
      const cnt = stats.subjectCounts[subj.id] || 0;
      const isMissing = stats.totalSessions > 0 && cnt === 0;
      return `
        <span class="coverage-chip ${isMissing ? 'missing' : ''}" title="${isMissing ? 'Not scheduled yet this week — click Auto-Generate or assign a slot' : `${cnt} Pomodoro slot${cnt === 1 ? '' : 's'} (${cnt * 25} min/wk)`}">
          <span class="subject-swatch" style="background:${escapeHtml(subj.color)}"></span>
          <span>${escapeHtml(subj.name)}</span>
          <span class="coverage-count">${cnt}×25m</span>
        </span>
      `;
    }).join('');
  }

  // Render Mobile Day Switcher
  const mobileTabs = document.getElementById('mobile-day-tabs');
  if (mobileTabs) {
    mobileTabs.innerHTML = DAYS_OF_WEEK.map(day => {
      const isOff = day.key === state.timetable.dayOff;
      const isActive = ui.mobileDayKey === day.key;
      return `
        <button type="button"
          class="mobile-day-tab ${isActive ? 'active' : ''}"
          data-mobile-day="${day.key}"
          role="tab"
          aria-selected="${isActive}">
          <span>${day.short}</span>
          ${isOff ? '<span class="off-tag">OFF</span>' : ''}
        </button>
      `;
    }).join('');
  }

  renderTimetableGrid();
}

function getSubjectById(id) {
  return state.gcseSubjects.find(s => s.id === id) || null;
}

function renderSlotCardHtml(dayKey, slotDef) {
  const isOff = dayKey === state.timetable.dayOff;
  if (isOff) {
    return `<div class="slot-card slot-rest-locked" title="Protected mandatory rest day">Rest Day</div>`;
  }

  const daySlots = (state.timetable.slots && state.timetable.slots[dayKey]) || {};
  const entry = daySlots[slotDef.time];
  const slotKey = `${dayKey}_${slotDef.time}`;
  const isDone = !!(state.timetable.completed && state.timetable.completed[slotKey]);

  if (!entry || entry.type === 'free') {
    return `
      <div class="slot-card slot-empty" data-edit-slot="${dayKey}|${slotDef.time}" role="button" tabindex="0" aria-label="Add revision slot on ${dayKey} at ${slotDef.label}">
        <span>+ Add 25m</span>
      </div>
    `;
  }

  if (entry.type === 'break') {
    return `
      <div class="slot-card slot-break" data-edit-slot="${dayKey}|${slotDef.time}" role="button" tabindex="0" title="Click to edit">
        <span>${escapeHtml(entry.label || 'Dinner & Rest')}</span>
      </div>
    `;
  }

  const subj = getSubjectById(entry.subjectId);
  const subjName = subj ? subj.name : entry.subjectId;
  const color = subj ? subj.color : '#1E7A56';
  const noteText = entry.customNote || entry.topicTitle || '25m focused revision';

  const playSvg = `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
  const checkSvg = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>`;

  return `
    <div class="slot-card slot-study ${isDone ? 'completed' : ''}"
      style="--slot-color:${escapeHtml(color)}"
      data-edit-slot="${dayKey}|${slotDef.time}"
      role="button"
      tabindex="0"
      title="Click to edit slot">
      <div class="slot-top">
        <span class="slot-subject-name">${escapeHtml(subjName)}</span>
        <div class="slot-mini-actions">
          <button type="button"
            class="slot-mini-btn"
            data-start-timer="${dayKey}|${slotDef.time}"
            title="Start 25-min Pomodoro timer"
            aria-label="Start 25-minute timer for ${escapeHtml(subjName)}">
            ${playSvg}
          </button>
          <button type="button"
            class="slot-mini-btn ${isDone ? 'done-active' : ''}"
            data-toggle-done="${slotKey}"
            title="${isDone ? 'Mark incomplete' : 'Mark Pomodoro complete'}"
            aria-label="Toggle completed">
            ${checkSvg}
          </button>
        </div>
      </div>
      <div class="slot-topic-note">${escapeHtml(noteText)}</div>
    </div>
  `;
}

function renderTimetableGrid() {
  const container = document.getElementById('timetable-grid-container');
  if (!container) return;

  // 1. Desktop 7-Day Grid
  let desktopHtml = `<div class="tt-grid">`;

  // Header Row
  desktopHtml += `<div class="tt-cell tt-head-cell">Time<span class="tt-head-sub">25m Pomodoro</span></div>`;
  for (const day of DAYS_OF_WEEK) {
    const isOff = day.key === state.timetable.dayOff;
    desktopHtml += `
      <div class="tt-cell tt-head-cell ${isOff ? 'is-day-off' : ''}">
        <span>${day.label}</span>
        <span class="tt-head-sub">${isOff ? 'Day Off (Rest)' : day.isWeekend ? 'Weekend Study' : 'School Day'}</span>
      </div>
    `;
  }

  // Morning Band (School Mon-Fri / Free Weekend / Rest Day)
  desktopHtml += `
    <div class="tt-cell tt-time-cell">
      <span class="tt-time-main">08:30–17:00</span>
      <span class="tt-time-sub">Daytime</span>
    </div>
  `;
  for (const day of DAYS_OF_WEEK) {
    const isOff = day.key === state.timetable.dayOff;
    if (isOff) {
      desktopHtml += `<div class="tt-cell tt-band-cell tt-rest-day-band">Mandatory Day Off</div>`;
    } else if (!day.isWeekend) {
      desktopHtml += `<div class="tt-cell tt-band-cell tt-school-band">School &amp; After-school Rest</div>`;
    } else {
      desktopHtml += `<div class="tt-cell tt-band-cell tt-weekend-free-band">Free Morning / Activities</div>`;
    }
  }

  // Ten 25-minute Evening Pomodoro Slots (17:00 – 22:00)
  for (const slotDef of EVENING_SLOTS) {
    desktopHtml += `
      <div class="tt-cell tt-time-cell">
        <span class="tt-time-main">${slotDef.time}–${slotDef.end}</span>
        <span class="tt-time-sub">${slotDef.breakLabel}</span>
      </div>
    `;
    for (const day of DAYS_OF_WEEK) {
      desktopHtml += `<div class="tt-cell">${renderSlotCardHtml(day.key, slotDef)}</div>`;
    }
  }

  // Bedtime Row (22:00)
  desktopHtml += `
    <div class="tt-cell tt-time-cell">
      <span class="tt-time-main">22:00</span>
      <span class="tt-time-sub">Sleep</span>
    </div>
  `;
  for (let i = 0; i < 7; i++) {
    desktopHtml += `<div class="tt-cell tt-band-cell tt-bedtime-band">Bedtime (10:00 PM)</div>`;
  }

  desktopHtml += `</div>`;

  // 2. Mobile / Tablet Single-Day Vertical Timeline
  const activeDay = DAYS_OF_WEEK.find(d => d.key === ui.mobileDayKey) || DAYS_OF_WEEK[0];
  const isMobileDayOff = activeDay.key === state.timetable.dayOff;

  let mobileHtml = `<div class="mobile-day-schedule">`;
  if (isMobileDayOff) {
    mobileHtml += `
      <div class="empty-state" style="background:var(--accent-soft);border-radius:var(--radius-md);color:var(--accent);">
        <h4>${activeDay.label} — Mandatory Day Off</h4>
        <p style="color:var(--ink-secondary);margin-bottom:0;">No revision slots are scheduled today. Recharge, rest, and enjoy your weekend!</p>
      </div>
    `;
  } else {
    mobileHtml += `
      <div class="mobile-band-card ${activeDay.isWeekend ? 'tt-weekend-free-band' : 'tt-school-band'}">
        <span>08:30 – 17:00</span>
        <span>${activeDay.isWeekend ? 'Weekend Free Daytime' : 'School & After-school Rest'}</span>
      </div>
    `;
    for (const slotDef of EVENING_SLOTS) {
      mobileHtml += `
        <div class="mobile-slot-row">
          <div class="mobile-slot-time">
            <span class="tt-time-main">${slotDef.time}–${slotDef.end}</span>
            <span class="tt-time-sub">${slotDef.breakLabel}</span>
          </div>
          <div>${renderSlotCardHtml(activeDay.key, slotDef)}</div>
        </div>
      `;
    }
    mobileHtml += `
      <div class="mobile-band-card tt-bedtime-band">
        <span>22:00</span>
        <span>Bedtime — Lights Out</span>
      </div>
    `;
  }
  mobileHtml += `</div>`;

  container.innerHTML = desktopHtml + mobileHtml;
}

// ============================================================================
// MODALS: Slot Editor, Manage GCSE Subjects, Pomodoro Timer, Share
// ============================================================================
function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('hidden');
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
  if (id === 'modal-timer') {
    pauseTimer();
  }
}

function openSlotEditor(dayKey, time) {
  if (dayKey === state.timetable.dayOff) return;
  ui.editingSlot = { dayKey, time };
  const day = DAYS_OF_WEEK.find(d => d.key === dayKey);
  const slotDef = EVENING_SLOTS.find(s => s.time === time);
  const existing = (state.timetable.slots[dayKey] && state.timetable.slots[dayKey][time]) || null;

  document.getElementById('modal-slot-subtitle').textContent = `${day.label} · ${slotDef.label} (25 min Pomodoro)`;

  const typeSelect = document.getElementById('slot-type-select');
  const subjSelect = document.getElementById('slot-subject-select');
  const customNote = document.getElementById('slot-custom-note');
  const breakLabel = document.getElementById('slot-break-label');

  // Populate GCSE subject options
  subjSelect.innerHTML = state.gcseSubjects.map(s =>
    `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`
  ).join('');

  if (!existing || existing.type === 'free') {
    typeSelect.value = 'study';
    subjSelect.value = state.gcseSubjects[0]?.id || 'biology';
    customNote.value = '';
    breakLabel.value = 'Dinner & Rest';
  } else if (existing.type === 'break') {
    typeSelect.value = 'break';
    breakLabel.value = existing.label || 'Dinner & Rest';
    customNote.value = '';
  } else {
    typeSelect.value = 'study';
    subjSelect.value = existing.subjectId || state.gcseSubjects[0]?.id || 'biology';
    customNote.value = existing.customNote || '';
    breakLabel.value = 'Dinner & Rest';
  }

  syncSlotEditorFields(existing ? existing.topicId : '');
  openModal('modal-slot');
}

function syncSlotEditorFields(selectedTopicId = '') {
  const typeVal = document.getElementById('slot-type-select').value;
  const studyFields = document.getElementById('slot-study-fields');
  const breakFields = document.getElementById('slot-break-fields');
  const topicGroup = document.getElementById('slot-science-topic-group');
  const topicSelect = document.getElementById('slot-topic-select');
  const subjId = document.getElementById('slot-subject-select').value;

  studyFields.classList.toggle('hidden', typeVal !== 'study');
  breakFields.classList.toggle('hidden', typeVal !== 'break');

  const isScience = ['biology', 'chemistry', 'physics'].includes(subjId);
  topicGroup.classList.toggle('hidden', !isScience);

  if (isScience) {
    const report = buildPriorityReport(state);
    const prioritized = report.ratedItems
      .filter(i => i.topic.subject === subjId)
      .map(i => ({ topic: i.topic, tag: `${i.rating}★` }));
    const unrated = report.unratedItems
      .filter(t => t.subject === subjId)
      .map(t => ({ topic: t, tag: 'Unrated' }));

    const allOptions = [...prioritized, ...unrated];
    topicSelect.innerHTML = `<option value="">— General ${SCIENCE_SUBJECTS[subjId].name} revision —</option>` +
      allOptions.map(({ topic, tag }) =>
        `<option value="${escapeHtml(topic.id)}" ${topic.id === selectedTopicId ? 'selected' : ''}>[${tag}] ${escapeHtml(topic.id)} ${escapeHtml(topic.title)}</option>`
      ).join('');
  }
}

function renderSubjectsModal() {
  const activeList = document.getElementById('active-subjects-list');
  const suggestedList = document.getElementById('suggested-subjects-list');
  const activeIds = new Set(state.gcseSubjects.map(s => s.id));

  activeList.innerHTML = state.gcseSubjects.map(s => `
    <span class="active-subj-chip">
      <span class="subject-swatch" style="background:${escapeHtml(s.color)}"></span>
      <span>${escapeHtml(s.name)}</span>
      ${s.isScience ? '' : `<button type="button" class="chip-remove" data-remove-subject="${escapeHtml(s.id)}" aria-label="Remove ${escapeHtml(s.name)}">&times;</button>`}
    </span>
  `).join('');

  const remainingSuggestions = SUGGESTED_GCSE_SUBJECTS.filter(s => !activeIds.has(s.id));
  suggestedList.innerHTML = remainingSuggestions.length
    ? remainingSuggestions.map(s => `
        <button type="button" class="suggested-subj-btn" data-add-suggested="${escapeHtml(s.id)}">
          <span>+ ${escapeHtml(s.name)}</span>
        </button>
      `).join('')
    : `<span style="font-size:12.5px;color:var(--ink-muted);">All suggested GCSE subjects have been added.</span>`;
}

// ============================================================================
// POMODORO 25-MINUTE TIMER LOGIC
// ============================================================================
const RING_CIRCUMFERENCE = 2 * Math.PI * 80; // r = 80 => ~502.65

function openTimerForSlot(dayKey, time) {
  const day = DAYS_OF_WEEK.find(d => d.key === dayKey);
  const entry = state.timetable.slots[dayKey]?.[time];
  const subj = entry ? getSubjectById(entry.subjectId) : null;

  timer.slotKey = `${dayKey}_${time}`;
  timer.label = subj ? `${subj.name}${entry.topicTitle ? ' · ' + entry.topicTitle : ''}` : 'Pomodoro Focus Session';

  document.getElementById('timer-session-meta').textContent = `${day.label} ${time} · ${timer.label}`;
  setTimerMode('focus');
  openModal('modal-timer');
}

function setTimerMode(mode) {
  pauseTimer();
  timer.mode = mode;
  timer.totalSeconds = mode === 'focus' ? 25 * 60 : 5 * 60;
  timer.remainingSeconds = timer.totalSeconds;
  document.getElementById('btn-timer-focus').classList.toggle('active', mode === 'focus');
  document.getElementById('btn-timer-break').classList.toggle('active', mode === 'break');
  document.getElementById('timer-phase-label').textContent = mode === 'focus' ? '25-Min Focus' : '5-Min Short Break';
  updateTimerDisplay();
}

function updateTimerDisplay() {
  const mins = String(Math.floor(timer.remainingSeconds / 60)).padStart(2, '0');
  const secs = String(timer.remainingSeconds % 60).padStart(2, '0');
  document.getElementById('timer-clock').textContent = `${mins}:${secs}`;

  const progress = 1 - timer.remainingSeconds / timer.totalSeconds;
  const offset = RING_CIRCUMFERENCE * progress;
  const ring = document.getElementById('timer-ring-progress');
  ring.style.strokeDashoffset = String(offset);
  ring.style.stroke = timer.mode === 'focus' ? 'var(--accent)' : 'var(--chem)';

  const toggleBtn = document.getElementById('btn-timer-toggle');
  toggleBtn.textContent = timer.running ? 'Pause' : (timer.remainingSeconds < timer.totalSeconds ? 'Resume' : (timer.mode === 'focus' ? 'Start Focus' : 'Start Break'));
}

function playGentleChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + idx * 0.16 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.16 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.16);
      osc.stop(ctx.currentTime + idx * 0.16 + 0.48);
    });
  } catch (_) {}
}

function toggleTimer() {
  if (timer.running) {
    pauseTimer();
  } else {
    timer.running = true;
    updateTimerDisplay();
    timer.intervalId = setInterval(() => {
      if (timer.remainingSeconds > 0) {
        timer.remainingSeconds--;
        updateTimerDisplay();
      } else {
        pauseTimer();
        playGentleChime();
        if (timer.mode === 'focus') {
          if (timer.slotKey) {
            state.timetable.completed[timer.slotKey] = true;
            persistAndRender();
          }
          showToast('Pomodoro complete! Take your 5-minute break.');
          setTimerMode('break');
        } else {
          showToast('Break finished — ready for your next 25-min Pomodoro!');
          setTimerMode('focus');
        }
      }
    }, 1000);
  }
}

function pauseTimer() {
  timer.running = false;
  if (timer.intervalId) {
    clearInterval(timer.intervalId);
    timer.intervalId = null;
  }
  updateTimerDisplay();
}

// ============================================================================
// EVENT BINDINGS
// ============================================================================
function bindStaticEvents() {
  // Primary Navigation (Desktop & Mobile)
  document.querySelectorAll('.nav-tab, .mobile-nav-btn').forEach(btn => {
    btn.addEventListener('click', () => setActiveView(btn.dataset.view));
  });

  // Student Name input
  const nameInput = document.getElementById('input-student-name');
  nameInput.addEventListener('input', e => {
    state.studentName = e.target.value;
    persistAndRender({ renderAll: false });
  });

  // Higher / Foundation Tier Switch
  document.querySelectorAll('.tier-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.tier = btn.dataset.tier;
      persistAndRender();
      showToast(`Switched to ${state.tier === 'foundation' ? 'Foundation' : 'Higher'} Tier`);
    });
  });

  // Snapshot Banner actions
  document.getElementById('btn-import-snapshot').addEventListener('click', () => {
    isTutorSnapshotMode = false;
    personalBackupState = null;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    document.getElementById('tutor-snapshot-banner').classList.add('hidden');
    persistAndRender();
    showToast('Student plan saved to this device');
  });

  document.getElementById('btn-exit-snapshot').addEventListener('click', () => {
    if (personalBackupState) {
      state = personalBackupState;
    } else {
      state = loadState();
    }
    isTutorSnapshotMode = false;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    document.getElementById('tutor-snapshot-banner').classList.add('hidden');
    renderApp();
    showToast('Returned to your saved plan');
  });

  // Checklist Subject Pills
  document.querySelectorAll('.subject-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      ui.subjectFilter = pill.dataset.subject;
      document.querySelectorAll('.subject-pill').forEach(p => p.classList.toggle('active', p === pill));
      renderChecklist();
    });
  });

  // Checklist Filters
  document.getElementById('input-topic-search').addEventListener('input', e => {
    ui.searchQuery = e.target.value;
    renderChecklist();
  });

  document.getElementById('select-paper-filter').addEventListener('change', e => {
    ui.paperFilter = e.target.value;
    renderChecklist();
  });

  document.getElementById('select-rating-filter').addEventListener('change', e => {
    ui.ratingFilter = e.target.value;
    renderChecklist();
  });

  document.getElementById('chk-rp-only').addEventListener('change', e => {
    ui.rpOnly = e.target.checked;
    renderChecklist();
  });

  document.getElementById('btn-toggle-expand-all').addEventListener('click', () => {
    const units = getActiveUnits(state.tier);
    const allCollapsed = units.every(u => ui.collapsedUnits.has(u.id));
    if (allCollapsed) {
      ui.collapsedUnits.clear();
    } else {
      units.forEach(u => ui.collapsedUnits.add(u.id));
    }
    renderChecklist();
  });

  // Priorities View Filters & Actions
  document.getElementById('select-priority-subject').addEventListener('change', e => {
    ui.prioritySubjectFilter = e.target.value;
    renderPrioritiesView();
  });

  document.getElementById('select-priority-band').addEventListener('change', e => {
    ui.priorityBandFilter = e.target.value;
    renderPrioritiesView();
  });

  document.getElementById('btn-print-report').addEventListener('click', () => {
    window.print();
  });

  document.getElementById('btn-sync-to-timetable').addEventListener('click', () => {
    if (!state.timetable.dayOff) {
      setActiveView('timetable');
      showToast('First choose your mandatory day off (Saturday or Sunday).');
      return;
    }
    state.timetable.slots = generateSmartTimetable(state);
    persistAndRender();
    setActiveView('timetable');
    showToast('Timetable updated with your highest-priority Science topics!');
  });

  // Timetable Mandatory Day Off Gate & Switcher
  document.querySelectorAll('[data-dayoff]').forEach(btn => {
    btn.addEventListener('click', () => {
      const chosen = btn.dataset.dayoff;
      const hadDayOff = !!state.timetable.dayOff;
      state.timetable.dayOff = chosen;
      // Clear any slots on the chosen rest day so it stays strictly rest-only
      if (state.timetable.slots[chosen]) {
        state.timetable.slots[chosen] = {};
      }
      // If switching or setting up for the first time with an empty schedule, auto-generate immediately
      const stats = getWeeklyTimetableStats(state);
      if (!hadDayOff || stats.totalSessions === 0) {
        state.timetable.slots = generateSmartTimetable(state);
      }
      persistAndRender();
      showToast(`${chosen === 'sat' ? 'Saturday' : 'Sunday'} set as your mandatory day off!`);
    });
  });

  document.getElementById('select-pomodoros-per-day').addEventListener('change', e => {
    state.timetable.pomodorosPerDay = Number(e.target.value);
    persistAndRender({ renderAll: false });
  });

  document.getElementById('select-dinner-slot').addEventListener('change', e => {
    state.timetable.dinnerSlot = e.target.value;
    persistAndRender({ renderAll: false });
  });

  document.getElementById('btn-auto-generate').addEventListener('click', () => {
    if (!state.timetable.dayOff) {
      showToast('Please choose Saturday or Sunday as your day off first.');
      return;
    }
    state.timetable.slots = generateSmartTimetable(state);
    persistAndRender();
    showToast('Smart 25-min Pomodoro timetable generated for all your GCSEs!');
  });

  document.getElementById('btn-reset-completed').addEventListener('click', () => {
    state.timetable.completed = {};
    persistAndRender();
    showToast('Weekly Pomodoro ticks cleared.');
  });

  document.getElementById('btn-clear-timetable').addEventListener('click', () => {
    state.timetable.slots = {};
    state.timetable.completed = {};
    persistAndRender();
    showToast('All timetable slots cleared.');
  });

  // Manage GCSE Subjects Modal
  document.getElementById('btn-manage-subjects').addEventListener('click', () => {
    renderSubjectsModal();
    openModal('modal-subjects');
  });

  document.getElementById('form-add-custom-subject').addEventListener('submit', e => {
    e.preventDefault();
    const input = document.getElementById('input-custom-subject');
    const name = input.value.trim();
    if (!name) return;
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36).slice(-3);
    state.gcseSubjects.push({
      id,
      name,
      color: pickSubjectColor(state.gcseSubjects.length),
      isScience: false
    });
    input.value = '';
    persistAndRender();
    renderSubjectsModal();
    showToast(`Added ${name} to your GCSE subjects.`);
  });

  // Slot Editor Modal Form
  document.getElementById('slot-type-select').addEventListener('change', () => syncSlotEditorFields());
  document.getElementById('slot-subject-select').addEventListener('change', () => syncSlotEditorFields());

  document.getElementById('form-slot-editor').addEventListener('submit', e => {
    e.preventDefault();
    if (!ui.editingSlot) return;
    const { dayKey, time } = ui.editingSlot;
    const typeVal = document.getElementById('slot-type-select').value;
    if (!state.timetable.slots[dayKey]) state.timetable.slots[dayKey] = {};

    if (typeVal === 'free') {
      delete state.timetable.slots[dayKey][time];
    } else if (typeVal === 'break') {
      state.timetable.slots[dayKey][time] = {
        type: 'break',
        label: document.getElementById('slot-break-label').value.trim() || 'Dinner & Rest'
      };
    } else {
      const subjectId = document.getElementById('slot-subject-select').value;
      const topicId = document.getElementById('slot-topic-select').value;
      const customNote = document.getElementById('slot-custom-note').value.trim();
      const foundTopic = topicId ? ALL_TOPICS.find(t => t.id === topicId) : null;
      state.timetable.slots[dayKey][time] = {
        type: 'study',
        subjectId,
        topicId: foundTopic ? foundTopic.id : '',
        topicTitle: foundTopic ? `${foundTopic.id} ${foundTopic.title}` : '',
        customNote
      };
    }

    closeModal('modal-slot');
    persistAndRender();
    showToast('Timetable slot saved.');
  });

  // Pomodoro Timer Modal Controls
  document.getElementById('btn-timer-focus').addEventListener('click', () => setTimerMode('focus'));
  document.getElementById('btn-timer-break').addEventListener('click', () => setTimerMode('break'));
  document.getElementById('btn-timer-toggle').addEventListener('click', toggleTimer);
  document.getElementById('btn-timer-reset').addEventListener('click', () => setTimerMode(timer.mode));
  document.getElementById('btn-timer-complete').addEventListener('click', () => {
    if (timer.slotKey) {
      state.timetable.completed[timer.slotKey] = true;
      persistAndRender();
    }
    closeModal('modal-timer');
    showToast('Pomodoro session marked complete!');
  });

  // Share & Backup Modal
  document.getElementById('btn-open-share').addEventListener('click', () => {
    const shareUrl = encodeTutorShareUrl(state);
    document.getElementById('input-share-url').value = shareUrl;
    openModal('modal-share');
  });

  document.getElementById('btn-copy-share-url').addEventListener('click', async () => {
    const input = document.getElementById('input-share-url');
    try {
      await navigator.clipboard.writeText(input.value);
      showToast('Tutor share link copied to clipboard!');
    } catch (_) {
      input.select();
      document.execCommand('copy');
      showToast('Tutor share link copied!');
    }
  });

  document.getElementById('btn-export-json').addEventListener('click', () => {
    exportStateJson(state);
    showToast('Backup JSON downloaded.');
  });

  document.getElementById('input-import-json').addEventListener('change', e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(reader.result);
        if (!imported || typeof imported !== 'object') throw new Error('Invalid file');
        state = {
          ...state,
          ...imported,
          ratings: imported.ratings || {},
          pinned: imported.pinned || {},
          gcseSubjects: Array.isArray(imported.gcseSubjects) && imported.gcseSubjects.length ? imported.gcseSubjects : state.gcseSubjects,
          timetable: {
            ...state.timetable,
            ...(imported.timetable || {})
          }
        };
        persistAndRender();
        closeModal('modal-share');
        showToast('Revision schedule restored from backup!');
      } catch (_) {
        showToast('Could not read that JSON backup file.');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  // Close Modals (close button or backdrop click or Escape key)
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
    backdrop.addEventListener('click', e => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach(m => closeModal(m.id));
    }
  });

  // Delegated Dynamic Click Handler (Ratings, Accordions, Pins, Timetable Slots, Subjects)
  document.addEventListener('click', e => {
    // 1. Confidence Rating Button (0★ – 3★)
    const rateBtn = e.target.closest('[data-rate-topic]');
    if (rateBtn) {
      const topicId = rateBtn.dataset.rateTopic;
      const val = Number(rateBtn.dataset.rateValue);
      state.ratings[topicId] = val;
      persistAndRender();
      return;
    }

    // 2. Unit Accordion Toggle
    const unitBtn = e.target.closest('[data-toggle-unit]');
    if (unitBtn) {
      const uid = unitBtn.dataset.toggleUnit;
      if (ui.collapsedUnits.has(uid)) {
        ui.collapsedUnits.delete(uid);
      } else {
        ui.collapsedUnits.add(uid);
      }
      renderChecklist();
      return;
    }

    // 3. Tutor Pin Topic Toggle
    const pinBtn = e.target.closest('[data-pin-topic]');
    if (pinBtn) {
      const tid = pinBtn.dataset.pinTopic;
      state.pinned[tid] = !state.pinned[tid];
      persistAndRender();
      showToast(state.pinned[tid] ? 'Pinned topic to top of tutor priorities' : 'Topic unpinned');
      return;
    }

    // 4. Jump / Reset Helper Buttons
    if (e.target.closest('#btn-reset-checklist-filters')) {
      ui.subjectFilter = 'all';
      ui.paperFilter = 'all';
      ui.ratingFilter = 'all';
      ui.rpOnly = false;
      ui.searchQuery = '';
      document.getElementById('input-topic-search').value = '';
      document.getElementById('select-paper-filter').value = 'all';
      document.getElementById('select-rating-filter').value = 'all';
      document.getElementById('chk-rp-only').checked = false;
      document.querySelectorAll('.subject-pill').forEach(p => p.classList.toggle('active', p.dataset.subject === 'all'));
      renderChecklist();
      return;
    }

    if (e.target.closest('#btn-jump-unrated')) {
      ui.ratingFilter = 'unrated';
      document.getElementById('select-rating-filter').value = 'unrated';
      setActiveView('checklist');
      return;
    }

    if (e.target.closest('#btn-go-checklist')) {
      setActiveView('checklist');
      return;
    }

    // 5. Timetable Mobile Day Tab
    const dayTab = e.target.closest('[data-mobile-day]');
    if (dayTab) {
      ui.mobileDayKey = dayTab.dataset.mobileDay;
      renderTimetableView();
      return;
    }

    // 6. Start Pomodoro Timer Button (must be checked BEFORE edit slot!)
    const timerBtn = e.target.closest('[data-start-timer]');
    if (timerBtn) {
      e.stopPropagation();
      const [dayKey, time] = timerBtn.dataset.startTimer.split('|');
      openTimerForSlot(dayKey, time);
      return;
    }

    // 7. Toggle Pomodoro Complete Tick (must be checked BEFORE edit slot!)
    const doneBtn = e.target.closest('[data-toggle-done]');
    if (doneBtn) {
      e.stopPropagation();
      const key = doneBtn.dataset.toggleDone;
      state.timetable.completed[key] = !state.timetable.completed[key];
      persistAndRender();
      return;
    }

    // 8. Edit Timetable Slot
    const slotCard = e.target.closest('[data-edit-slot]');
    if (slotCard) {
      const [dayKey, time] = slotCard.dataset.editSlot.split('|');
      openSlotEditor(dayKey, time);
      return;
    }

    // 9. Remove GCSE Subject
    const remSubj = e.target.closest('[data-remove-subject]');
    if (remSubj) {
      const id = remSubj.dataset.removeSubject;
      state.gcseSubjects = state.gcseSubjects.filter(s => s.id !== id);
      persistAndRender();
      renderSubjectsModal();
      return;
    }

    // 10. Add Suggested GCSE Subject
    const addSug = e.target.closest('[data-add-suggested]');
    if (addSug) {
      const id = addSug.dataset.addSuggested;
      const found = SUGGESTED_GCSE_SUBJECTS.find(s => s.id === id);
      if (found && !state.gcseSubjects.some(s => s.id === found.id)) {
        state.gcseSubjects.push({ ...found, isScience: false });
        persistAndRender();
        renderSubjectsModal();
      }
    }
  });
}

// Start Application
init();
