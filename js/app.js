// Science Revision Schedule — Streamlined, Student- & Tutor-Friendly Controller
import { SCIENCE_SUBJECTS, ALL_TOPICS } from './syllabus.js';
import {
  SUGGESTED_GCSE_SUBJECTS,
  loadState,
  saveState,
  recordTopicRating,
  encodeTutorShareUrl,
  decodeTutorShareFromHash,
  exportStateJson
} from './storage.js';
import {
  REVIEW_INTERVAL_DAYS,
  getActiveUnits,
  getTopicReviewMeta,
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
// State & Calm Default UI Settings
// ============================================================================
let state = loadState();
let isTutorSnapshotMode = false;
let personalBackupState = null;

const ui = {
  activeView: 'checklist',       // 'checklist' | 'priorities' | 'timetable'
  activeSubject: 'biology',      // 'biology' | 'chemistry' | 'physics'
  filterMode: 'all',             // 'all' | 'unrated' | 'urgent' | 'practicals'
  searchQuery: '',
  expandedUnits: new Set(['4.1', '5.1', '6.1']), // Only 1st unit open per subject by default!
  prioritySubject: 'all',
  priorityBand: 'needs-work',
  mobileDayKey: getTodayDayKey(),
  editingSlot: null,
  doomExam: 'biology'            // 'biology' | 'chemistry' | 'physics'
};

const DOOM_EXAMS = {
  biology:   { iso: '2027-05-11T09:00:00+01:00', label: 'BIOLOGY PAPER 1 · 11 MAY 2027 · 09:00 AM' },
  chemistry: { iso: '2027-05-17T09:00:00+01:00', label: 'CHEMISTRY PAPER 1 · 17 MAY 2027 · 09:00 AM' },
  physics:   { iso: '2027-05-25T09:00:00+01:00', label: 'PHYSICS PAPER 1 · 25 MAY 2027 · 09:00 AM' }
};

function computeCalendarCountdown(nowDate, targetDate) {
  if (targetDate <= nowDate) {
    return { months: 0, days: 0, hours: 0, mins: 0, secs: 0 };
  }
  let months = 0;
  let cursor = new Date(nowDate.getTime());
  while (months < 120) {
    const origDay = nowDate.getDate();
    const next = new Date(nowDate.getFullYear(), nowDate.getMonth() + months + 1, 1);
    const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    next.setDate(Math.min(origDay, maxDay));
    next.setHours(nowDate.getHours(), nowDate.getMinutes(), nowDate.getSeconds(), nowDate.getMilliseconds());
    if (next <= targetDate) {
      months++;
      cursor = next;
    } else {
      break;
    }
  }
  let remSec = Math.max(0, Math.floor((targetDate.getTime() - cursor.getTime()) / 1000));
  const days = Math.floor(remSec / 86400);
  remSec %= 86400;
  const hours = Math.floor(remSec / 3600);
  remSec %= 3600;
  const mins = Math.floor(remSec / 60);
  const secs = remSec % 60;
  return { months, days, hours, mins, secs };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function updateDoomsdayClock() {
  const exam = DOOM_EXAMS[ui.doomExam] || DOOM_EXAMS.biology;
  const target = new Date(exam.iso);
  const { months, days, hours, mins, secs } = computeCalendarCountdown(new Date(), target);

  const mEl = document.getElementById('doom-months');
  const dEl = document.getElementById('doom-days');
  const hEl = document.getElementById('doom-hours');
  const minEl = document.getElementById('doom-mins');
  const sEl = document.getElementById('doom-secs');
  const labelEl = document.getElementById('doomsday-target-label');

  if (mEl) mEl.textContent = pad2(months);
  if (dEl) dEl.textContent = pad2(days);
  if (hEl) hEl.textContent = pad2(hours);
  if (minEl) minEl.textContent = pad2(mins);
  if (sEl) sEl.textContent = pad2(secs);
  if (labelEl) labelEl.textContent = exam.label;
}

function startDoomsdayCountdown() {
  updateDoomsdayClock();
  setInterval(updateDoomsdayClock, 1000);
  document.querySelectorAll('[data-doom-exam]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.doomExam = btn.dataset.doomExam;
      document.querySelectorAll('[data-doom-exam]').forEach(b => b.classList.toggle('active', b === btn));
      updateDoomsdayClock();
    });
  });
}

const timer = {
  mode: 'focus',
  totalSeconds: 25 * 60,
  remainingSeconds: 25 * 60,
  running: false,
  intervalId: null,
  slotKey: null,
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

function format12h(hhmm) {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr} ${suffix}`;
}

function formatSlotRange(slotDef) {
  const startShort = format12h(slotDef.time).replace(' PM', '');
  const endFull = format12h(slotDef.end);
  return `${startShort}–${endFull}`;
}

// ============================================================================
// Toast & Auto-Save Indicator
// ============================================================================
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

let saveTimer = null;
function persistAndRender(render = true) {
  if (!isTutorSnapshotMode) {
    saveState(state);
    const label = document.getElementById('save-indicator-text');
    if (label) {
      label.textContent = 'Saving…';
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { label.textContent = 'Saved'; }, 300);
    }
  }
  if (render) renderApp();
}

// ============================================================================
// Init & View Switching
// ============================================================================
function init() {
  const shared = decodeTutorShareFromHash();
  if (shared) {
    personalBackupState = state;
    state = shared;
    isTutorSnapshotMode = true;
    ui.activeView = 'priorities';
    const banner = document.getElementById('tutor-snapshot-banner');
    const details = document.getElementById('snapshot-banner-details');
    banner.classList.remove('hidden');
    details.textContent = `${shared.studentName || 'Student'} · ${shared.tier === 'foundation' ? 'Foundation' : 'Higher'} Tier`;
  }

  startDoomsdayCountdown();
  bindEvents();
  renderApp();
}

function setActiveView(view) {
  ui.activeView = view;
  document.querySelectorAll('.view-section').forEach(s => {
    s.classList.toggle('active', s.id === `view-${view}`);
  });
  document.querySelectorAll('.nav-tab, .mobile-nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.view === view);
  });
  renderActiveView();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderApp() {
  syncProfileHeader();
  updateUrgentBadges();
  renderActiveView();
}

function syncProfileHeader() {
  const label = document.getElementById('header-profile-label');
  if (label) {
    const tierShort = state.tier === 'foundation' ? 'Foundation' : 'Higher';
    label.textContent = state.studentName?.trim()
      ? `${state.studentName.trim()} · ${tierShort}`
      : `${tierShort} Tier`;
  }
  const nameInput = document.getElementById('input-student-name');
  if (nameInput && nameInput.value !== (state.studentName || '')) {
    nameInput.value = state.studentName || '';
  }
  document.querySelectorAll('[data-tier]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tier === state.tier);
  });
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

function renderActiveView() {
  if (ui.activeView === 'checklist') {
    renderSubjectTabs();
    renderChecklist();
  } else if (ui.activeView === 'priorities') {
    renderPrioritiesView();
  } else if (ui.activeView === 'timetable') {
    renderTimetableView();
  }
}

// ============================================================================
// Unified 4-Step Confidence Control (0★ | 1★ | 2★ | 3★)
// ============================================================================
function renderConfidencePicker(topicId, currentRating) {
  const options = [
    { val: 0, label: '0★', title: '0★ — Not confident at all' },
    { val: 1, label: '1★', title: '1★ — Needs work' },
    { val: 2, label: '2★', title: '2★ — Getting there' },
    { val: 3, label: '3★', title: '3★ — Very confident' }
  ];

  return `
    <div class="confidence-picker" role="group" aria-label="Confidence rating for topic ${escapeHtml(topicId)}">
      ${options.map(o => `
        <button type="button"
          class="conf-opt opt-${o.val} ${currentRating === o.val ? 'selected' : ''}"
          data-rate-topic="${escapeHtml(topicId)}"
          data-rate-value="${o.val}"
          title="${o.title}"
          aria-label="${o.title}"
          aria-pressed="${currentRating === o.val ? 'true' : 'false'}">
          ${o.label}
        </button>
      `).join('')}
    </div>
  `;
}

// ============================================================================
// VIEW 1: SCIENCE REVISION CHECKLIST
// ============================================================================
function renderSubjectTabs() {
  const container = document.getElementById('subject-tabs-grid');
  if (!container) return;
  const report = buildPriorityReport(state);

  container.innerHTML = ['biology', 'chemistry', 'physics'].map(subjId => {
    const s = report.subjectStats[subjId];
    const pct = s.total ? Math.round((s.ratedCount / s.total) * 100) : 0;
    const days = getDaysUntil(s.subject.paper1Date);
    const isActive = ui.activeSubject === subjId;
    const examShort = s.subject.paper1Label.split('(')[0].trim().replace(' 2027', '');

    return `
      <button type="button"
        class="subject-tab-card subj-${subjId} ${isActive ? 'active' : ''}"
        data-select-subject="${subjId}"
        role="tab"
        aria-selected="${isActive}">
        <div class="subject-tab-top">
          <span class="subject-tab-name">${s.subject.name}</span>
          <span class="subject-exam-chip">P1 · ${examShort}${days > 0 ? ` (${days}d)` : ''}</span>
        </div>
        <div class="subject-tab-bar" aria-hidden="true">
          <div class="subject-tab-fill" style="width:${pct}%"></div>
        </div>
        <div class="subject-tab-meta">
          <span>${s.ratedCount}/${s.total} rated</span>
          <span>${s.urgentCount > 0 ? `${s.urgentCount} urgent` : (s.avg !== null ? `${s.avg.toFixed(1)}★ avg` : 'Start rating')}</span>
        </div>
      </button>
    `;
  }).join('');
}

function formatShortDate(dateObj) {
  if (!dateObj || Number.isNaN(dateObj.getTime())) return '';
  return dateObj.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatDayMonth(dateObj) {
  if (!dateObj || Number.isNaN(dateObj.getTime())) return '';
  return dateObj.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function renderTopicHistoryLine(meta) {
  if (!meta || !meta.isRated) return '';
  const ratedStr = formatShortDate(meta.lastRatedAt);
  const nextStr = formatDayMonth(meta.nextReviewDate);
  const parts = [];

  if (meta.isDueForReview) {
    parts.push(`<span class="mini-tag tag-due">15-Day Self-Assessment Due (${meta.daysSinceRated}d ago)</span>`);
  }
  if (meta.delta > 0) {
    parts.push(`<span class="mini-tag tag-improved">↑ Improved ${meta.firstRating}★ → ${meta.latestRating}★</span>`);
  }
  const dateInfo = meta.isDueForReview
    ? `Last checked ${ratedStr} · Tap any star to re-assess today`
    : `Checked ${ratedStr} · Next 15-day check-in: ${nextStr} (in ${meta.daysUntilReview}d)`;

  return `<div class="topic-history-line">${parts.join('')}<span>${dateInfo}</span></div>`;
}

function renderChecklist() {
  const container = document.getElementById('checklist-container');
  if (!container) return;

  const report = buildPriorityReport(state);

  // Update 15d Review filter pill count & checklist due banner
  const duePill = document.getElementById('btn-filter-due');
  if (duePill) {
    duePill.textContent = report.dueCount > 0 ? `15d Review (${report.dueCount})` : '15d Review';
  }
  const reviewBanner = document.getElementById('checklist-review-banner');
  if (reviewBanner) {
    if (report.dueCount > 0) {
      reviewBanner.classList.remove('hidden');
      reviewBanner.innerHTML = `
        <div class="review-due-text">
          <strong>${report.dueCount} topic${report.dueCount === 1 ? ' is' : 's are'} ready for a ${REVIEW_INTERVAL_DAYS}-day self-assessment</strong>
          <span>Re-rate your confidence to track how much you've improved over the last ${REVIEW_INTERVAL_DAYS} days.</span>
        </div>
        <button id="btn-review-due-now" class="btn btn-primary btn-sm" type="button">Self-Assess Due Topics</button>
      `;
    } else {
      reviewBanner.classList.add('hidden');
    }
  }

  const q = ui.searchQuery.trim().toLowerCase();
  const isFiltering = q.length > 0 || ui.filterMode !== 'all';

  const units = getActiveUnits(state.tier)
    .filter(u => u.subject === ui.activeSubject)
    .map(u => {
      const topics = u.topics.filter(t => {
        const r = state.ratings[t.id];
        const isRated = r === 0 || r === 1 || r === 2 || r === 3;

        if (ui.filterMode === 'unrated' && isRated) return false;
        if (ui.filterMode === 'urgent' && !(r === 0 || r === 1)) return false;
        if (ui.filterMode === 'due' && !getTopicReviewMeta(t.id, state).isDueForReview) return false;
        if (ui.filterMode === 'practicals' && (!t.practicals || t.practicals.length === 0)) return false;

        if (q) {
          const hay = `${t.id} ${t.title} ${t.section} ${u.title} ${(t.practicals || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      return { ...u, topics };
    })
    .filter(u => u.topics.length > 0);

  if (units.length === 0) {
    const emptyMsg = ui.filterMode === 'due'
      ? `No ${SCIENCE_SUBJECTS[ui.activeSubject].name} topics are due for a 15-day self-assessment right now. Check the Progress tab to see upcoming check-in dates.`
      : ui.filterMode === 'urgent'
        ? 'No 0★ or 1★ topics yet in this subject. Switch back to All to rate topics.'
        : 'Try clearing your search or switching back to All topics.';
    container.innerHTML = `
      <div class="card-panel empty-box">
        <h4>No ${SCIENCE_SUBJECTS[ui.activeSubject].name} topics match this filter</h4>
        <p>${emptyMsg}</p>
        <button id="btn-reset-checklist-filters" class="btn btn-outline btn-sm" type="button">Show All ${SCIENCE_SUBJECTS[ui.activeSubject].name} Topics</button>
      </div>
    `;
    return;
  }

  const subjMeta = SCIENCE_SUBJECTS[ui.activeSubject];
  const tierSuffix = state.tier === 'foundation' ? 'F' : 'H';
  const days = getDaysUntil(subjMeta.paper1Date);

  const paper1Units = units.filter(u => u.paper === 1);
  const paper2Units = units.filter(u => u.paper === 2);

  const chevronSvg = `<svg class="unit-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`;

  function renderUnitCard(unit) {
    const isExpanded = isFiltering || ui.expandedUnits.has(unit.id);
    let sum = 0;
    let rated = 0;
    let urgent = 0;
    let dueCnt = 0;
    for (const t of unit.topics) {
      const r = state.ratings[t.id];
      if (r === 0 || r === 1 || r === 2 || r === 3) {
        sum += r;
        rated++;
        if (r <= 1) urgent++;
        if (getTopicReviewMeta(t.id, state).isDueForReview) dueCnt++;
      }
    }

    const statusPill = dueCnt > 0
      ? `<span class="unit-pill" style="background:#FFF1D6;color:#8F4F00;">${dueCnt} review due</span>`
      : urgent > 0
        ? `<span class="unit-pill urgent-pill">${urgent} needs work</span>`
        : rated > 0
          ? `<span class="unit-pill">${(sum / rated).toFixed(1)}★ avg</span>`
          : `<span class="unit-pill">${unit.topics.length} topics</span>`;

    let lastSub = null;
    const rowsHtml = unit.topics.map(t => {
      let subBanner = '';
      if (t.section && t.section !== unit.title && t.section !== lastSub) {
        lastSub = t.section;
        subBanner = `<div class="subhead-row">${escapeHtml(t.section)}</div>`;
      }
      const badges = [];
      if (t.htOnly) badges.push(`<span class="mini-tag tag-ht">Higher Tier</span>`);
      if (t.practicals && t.practicals.length) {
        t.practicals.forEach(rp => badges.push(`<span class="mini-tag tag-rp">${escapeHtml(rp)}</span>`));
      }
      const reviewMeta = getTopicReviewMeta(t.id, state);

      return `
        ${subBanner}
        <div class="topic-row">
          <div class="topic-main">
            <span class="topic-code">${escapeHtml(t.id)}</span>
            <div>
              <div class="topic-title">${escapeHtml(t.title)}</div>
              ${badges.length ? `<div class="topic-badges">${badges.join('')}</div>` : ''}
              ${renderTopicHistoryLine(reviewMeta)}
            </div>
          </div>
          ${renderConfidencePicker(t.id, state.ratings[t.id])}
        </div>
      `;
    }).join('');

    return `
      <article class="unit-card subj-${unit.subject} ${isExpanded ? '' : 'collapsed'}" id="unit-${unit.id.replace(/\./g, '-')}">
        <button class="unit-toggle" type="button" data-toggle-unit="${escapeHtml(unit.id)}" aria-expanded="${isExpanded}">
          <div class="unit-left">
            <span class="unit-code">${escapeHtml(unit.id)}</span>
            <div>
              <div class="unit-title">${escapeHtml(unit.title)}</div>
              <div class="unit-sub">${rated} of ${unit.topics.length} topics rated</div>
            </div>
          </div>
          <div class="unit-right">
            ${statusPill}
            ${chevronSvg}
          </div>
        </button>
        <div class="unit-body">${rowsHtml}</div>
      </article>
    `;
  }

  let html = '';
  if (paper1Units.length) {
    html += `
      <div>
        <div class="paper-group-header">
          <h2 class="paper-group-title">
            <span>${subjMeta.name} Paper 1</span>
            <span class="paper-exam-tag">${subjMeta.paper1Code}${tierSuffix} · ${subjMeta.paper1Label}${days > 0 ? ` · ${days} days` : ''}</span>
          </h2>
        </div>
        <div class="units-stack">${paper1Units.map(renderUnitCard).join('')}</div>
      </div>
    `;
  }
  if (paper2Units.length) {
    html += `
      <div>
        <div class="paper-group-header">
          <h2 class="paper-group-title">
            <span>${subjMeta.name} Paper 2</span>
            <span class="paper-exam-tag">${subjMeta.paper2Code}${tierSuffix} · 1h 15m</span>
          </h2>
        </div>
        <div class="units-stack">${paper2Units.map(renderUnitCard).join('')}</div>
      </div>
    `;
  }

  container.innerHTML = html;
}

// ============================================================================
// VIEW 2: PROGRESS, 15-DAY SELF-ASSESSMENT & PRIORITIES
// ============================================================================
function renderPrioritiesView() {
  const report = buildPriorityReport(state);

  // 0. Student Progress KPI Summary Strip
  const kpiStrip = document.getElementById('student-progress-strip');
  if (kpiStrip) {
    const pct = report.totalTopics ? Math.round((report.totalRated / report.totalTopics) * 100) : 0;
    const avgLabel = report.overallAvg !== null ? `${report.overallAvg.toFixed(1)}★ / 3.0` : '—';
    const nextReviewText = report.dueCount > 0
      ? `${report.dueCount} due now`
      : report.nextUpcomingReviewDate
        ? formatDayMonth(report.nextUpcomingReviewDate)
        : 'None scheduled';
    const nextReviewSub = report.dueCount > 0
      ? `Last checked ${REVIEW_INTERVAL_DAYS}+ days ago`
      : report.nextUpcomingReviewDate
        ? `Next ${REVIEW_INTERVAL_DAYS}-day check-in`
        : 'Rate a topic to start';

    kpiStrip.innerHTML = `
      <div class="kpi-card">
        <span class="kpi-label">Topics Checked</span>
        <span class="kpi-value">${report.totalRated} / ${report.totalTopics}</span>
        <span class="kpi-sub">${pct}% of syllabus rated</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Average Confidence</span>
        <span class="kpi-value">${avgLabel}</span>
        <span class="kpi-sub">${report.confidentCount} mastered at 3★</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Topics Improved</span>
        <span class="kpi-value">${report.improvedCount} ↑</span>
        <span class="kpi-sub">${report.totalCheckIns} dated check-in${report.totalCheckIns === 1 ? '' : 's'}</span>
      </div>
      <div class="kpi-card ${report.dueCount > 0 ? 'kpi-alert' : ''}">
        <span class="kpi-label">15-Day Self-Assessment</span>
        <span class="kpi-value">${nextReviewText}</span>
        <span class="kpi-sub">${nextReviewSub}</span>
      </div>
    `;
  }

  // 0.5. 15-Day Self-Assessment & Recent Progress Log Panel
  const reviewPanel = document.getElementById('review-checkin-panel');
  if (reviewPanel) {
    if (report.dueForReviewItems.length > 0) {
      reviewPanel.innerHTML = `
        <div class="review-panel-head">
          <div>
            <h3 class="card-panel-title">15-Day Self-Assessment Check-In</h3>
            <p class="card-panel-sub">It's been ${REVIEW_INTERVAL_DAYS}+ days since these topics were assessed — tap a star to record your updated confidence today.</p>
          </div>
          <span class="review-badge is-due">${report.dueForReviewItems.length} due now</span>
        </div>
        <div class="review-list">
          ${report.dueForReviewItems.slice(0, 8).map(item => {
            const t = item.topic;
            const subjClass = t.subject === 'biology' ? 'tag-bio' : t.subject === 'chemistry' ? 'tag-chem' : 'tag-phys';
            return `
              <div class="review-row">
                <div class="review-row-info">
                  <div class="topic-title">
                    <strong style="font-family:var(--font-mono);font-size:12.5px;color:var(--ink-muted);margin-right:6px;">${escapeHtml(t.id)}</strong>
                    ${escapeHtml(t.title)}
                  </div>
                  <div class="topic-badges">
                    <span class="mini-tag ${subjClass}">${SCIENCE_SUBJECTS[t.subject].name}</span>
                    <span class="mini-tag tag-due">Checked ${formatShortDate(item.review.lastRatedAt)} (${item.review.daysSinceRated}d ago)</span>
                    ${item.review.delta > 0 ? `<span class="mini-tag tag-improved">↑ ${item.review.firstRating}★ → ${item.rating}★</span>` : ''}
                  </div>
                </div>
                ${renderConfidencePicker(t.id, item.rating)}
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else if (report.recentActivity.length > 0) {
      reviewPanel.innerHTML = `
        <div class="review-panel-head">
          <div>
            <h3 class="card-panel-title">Progress Log &amp; Upcoming 15-Day Self-Assessments</h3>
            <p class="card-panel-sub">Every topic click is date-stamped automatically. You'll be prompted to self-assess again 15 days later.</p>
          </div>
          <span class="review-badge">All caught up ✓</span>
        </div>
        <div class="review-list">
          ${report.recentActivity.slice(0, 6).map(item => {
            const t = item.topic;
            const subjClass = t.subject === 'biology' ? 'tag-bio' : t.subject === 'chemistry' ? 'tag-chem' : 'tag-phys';
            return `
              <div class="review-row">
                <div class="review-row-info">
                  <div class="topic-title">
                    <strong style="font-family:var(--font-mono);font-size:12.5px;color:var(--ink-muted);margin-right:6px;">${escapeHtml(t.id)}</strong>
                    ${escapeHtml(t.title)}
                  </div>
                  <div class="topic-badges">
                    <span class="mini-tag ${subjClass}">${SCIENCE_SUBJECTS[t.subject].name}</span>
                    <span class="mini-tag chip-${item.rating}">${item.rating}★</span>
                    ${item.review.delta > 0 ? `<span class="mini-tag tag-improved">↑ Improved ${item.review.firstRating}★ → ${item.rating}★</span>` : ''}
                    <span class="mini-tag tag-paper">Checked ${formatShortDate(item.review.lastRatedAt)}</span>
                  </div>
                </div>
                <span class="review-date-pill">15d review: ${formatDayMonth(item.review.nextReviewDate)} (in ${item.review.daysUntilReview}d)</span>
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else {
      reviewPanel.innerHTML = `
        <div class="review-panel-head">
          <div>
            <h3 class="card-panel-title">Progress Log &amp; 15-Day Self-Assessments</h3>
            <p class="card-panel-sub">Click any topic in the Checklist to record today's date — we'll automatically remind you to self-assess again every 15 days.</p>
          </div>
          <span class="review-badge">15-day cycle ready</span>
        </div>
      `;
    }
  }

  // 1. Subject Readiness Cards with 4-Colour Stacked Bar
  const grid = document.getElementById('tutor-subject-grid');
  if (grid) {
    grid.innerHTML = ['biology', 'chemistry', 'physics'].map(subjId => {
      const s = report.subjectStats[subjId];
      const denom = s.total || 1;
      const w0 = (s.counts[0] / denom) * 100;
      const w1 = (s.counts[1] / denom) * 100;
      const w2 = (s.counts[2] / denom) * 100;
      const w3 = (s.counts[3] / denom) * 100;

      return `
        <div class="readiness-card subj-${subjId}">
          <div class="readiness-head">
            <span class="readiness-subj">${s.subject.name}</span>
            <span class="readiness-score">${s.avg !== null ? `${s.avg.toFixed(1)}★ / 3.0` : 'Unrated'}</span>
          </div>
          <div class="stacked-bar" title="0★ Red · 1★ Orange · 2★ Amber · 3★ Green">
            ${w0 > 0 ? `<div class="seg-0" style="width:${w0}%"></div>` : ''}
            ${w1 > 0 ? `<div class="seg-1" style="width:${w1}%"></div>` : ''}
            ${w2 > 0 ? `<div class="seg-2" style="width:${w2}%"></div>` : ''}
            ${w3 > 0 ? `<div class="seg-3" style="width:${w3}%"></div>` : ''}
          </div>
          <div class="readiness-foot">
            <span>${s.ratedCount}/${s.total} rated</span>
            <div class="mini-counts">
              <span class="chip-0">${s.counts[0]}× 0★</span>
              <span class="chip-1">${s.counts[1]}× 1★</span>
              <span class="chip-2">${s.counts[2]}× 2★</span>
              <span class="chip-3">${s.counts[3]}× 3★</span>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  // 2. Gentle Unrated Reminder
  const callout = document.getElementById('unrated-callout');
  if (callout) {
    if (report.totalRated > 0 && report.unratedCount > 0) {
      callout.classList.remove('hidden');
      callout.innerHTML = `
        <span><strong>${report.unratedCount}</strong> topics still haven't been rated yet.</span>
        <button id="btn-jump-unrated" class="btn btn-outline btn-sm" type="button">Rate Remaining Topics</button>
      `;
    } else {
      callout.classList.add('hidden');
    }
  }

  // 3. Ranked Priority List
  const list = document.getElementById('priority-list-container');
  if (list) {
    const filtered = report.ratedItems.filter(item => {
      if (ui.prioritySubject !== 'all' && item.topic.subject !== ui.prioritySubject) return false;
      if (ui.priorityBand === 'needs-work') return item.rating <= 1 || item.isPinned;
      if (ui.priorityBand === 'due') return item.review.isDueForReview;
      if (['0', '1', '2', '3'].includes(ui.priorityBand)) return String(item.rating) === ui.priorityBand;
      return true;
    });

    if (report.totalRated === 0) {
      list.innerHTML = `
        <div class="empty-box">
          <h4>No priority list yet</h4>
          <p>Rate your confidence from <strong>0★ to 3★</strong> in the Science Checklist and your revision priorities will appear here automatically.</p>
          <button id="btn-go-checklist" class="btn btn-primary" type="button">Go to Checklist</button>
        </div>
      `;
    } else if (filtered.length === 0) {
      list.innerHTML = `
        <div class="empty-box">
          <h4>No topics in this filter</h4>
          <p>${ui.priorityBand === 'due'
            ? 'No topics are overdue for their 15-day self-assessment right now!'
            : ui.priorityBand === 'needs-work'
              ? 'No 0★ or 1★ topics here! Tap "All Rated" above to review 2★ and 3★ topics.'
              : 'Try selecting another subject or priority pill above.'}</p>
        </div>
      `;
    } else {
      const pinSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/></svg>`;

      list.innerHTML = filtered.map((item, idx) => {
        const t = item.topic;
        const subjClass = t.subject === 'biology' ? 'tag-bio' : t.subject === 'chemistry' ? 'tag-chem' : 'tag-phys';
        return `
          <div class="priority-row">
            <div class="priority-left">
              <span class="rank-num">#${idx + 1}</span>
              <div>
                <div class="topic-title">
                  <strong style="font-family:var(--font-mono);font-size:12.5px;color:var(--ink-muted);margin-right:6px;">${escapeHtml(t.id)}</strong>
                  ${escapeHtml(t.title)}
                </div>
                <div class="topic-badges">
                  <span class="mini-tag ${subjClass}">${SCIENCE_SUBJECTS[t.subject].name}</span>
                  <span class="mini-tag tag-paper">Paper ${t.paper}</span>
                  ${t.practicals && t.practicals.length ? `<span class="mini-tag tag-rp">${escapeHtml(t.practicals[0])}</span>` : ''}
                  ${item.isPinned ? `<span class="mini-tag tag-phys">Tutor Pinned</span>` : ''}
                </div>
                ${renderTopicHistoryLine(item.review)}
              </div>
            </div>
            <div class="priority-right">
              ${renderConfidencePicker(t.id, item.rating)}
              <button type="button"
                class="pin-btn ${item.isPinned ? 'pinned' : ''}"
                data-pin-topic="${escapeHtml(t.id)}"
                title="${item.isPinned ? 'Unpin from #1' : 'Pin topic to #1 for tutoring'}"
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

  // 4. Weakest Chapters Sidebar (clickable to jump straight to that unit!)
  const weakEl = document.getElementById('weakest-units-container');
  if (weakEl) {
    if (report.weakestUnits.length === 0) {
      weakEl.innerHTML = `
        <div class="empty-box">
          <p>Rate topics in any chapter to see your weakest chapters ranked here.</p>
        </div>
      `;
    } else {
      weakEl.innerHTML = report.weakestUnits.map(u => {
        const pct = Math.round((u.avg / 3) * 100);
        const col = u.avg < 1 ? 'var(--c0)' : u.avg < 1.8 ? 'var(--c1)' : u.avg < 2.5 ? '#D99B00' : 'var(--c3)';
        return `
          <button type="button" class="weak-row" data-jump-unit="${escapeHtml(u.unit.subject)}|${escapeHtml(u.unit.id)}">
            <div class="weak-top">
              <span class="weak-name">${escapeHtml(u.unit.id)} ${escapeHtml(u.unit.title)}</span>
              <span class="weak-avg" style="color:${col}">${u.avg.toFixed(1)}★</span>
            </div>
            <div class="weak-bar">
              <div class="weak-bar-fill" style="width:${pct}%;background:${col}"></div>
            </div>
            <div class="weak-meta">
              <span>${SCIENCE_SUBJECTS[u.unit.subject].name} · Paper ${u.unit.paper}</span>
              <span>${u.counts[0]} critical · ${u.counts[1]} high</span>
            </div>
          </button>
        `;
      }).join('');
    }
  }
}

// ============================================================================
// VIEW 3: POMODORO REVISION TIMETABLE (5:00 PM – 10:00 PM BEDTIME)
// ============================================================================
function renderTimetableView() {
  const gate = document.getElementById('day-off-gate');
  const workspace = document.getElementById('timetable-workspace');
  const headerActions = document.getElementById('tt-header-actions');

  if (!state.timetable.dayOff) {
    gate.classList.remove('hidden');
    workspace.classList.add('hidden');
    headerActions.classList.add('hidden');
    return;
  }

  gate.classList.add('hidden');
  workspace.classList.remove('hidden');
  headerActions.classList.remove('hidden');

  document.getElementById('btn-dayoff-sat').classList.toggle('active', state.timetable.dayOff === 'sat');
  document.getElementById('btn-dayoff-sun').classList.toggle('active', state.timetable.dayOff === 'sun');
  document.getElementById('select-pomodoros-per-day').value = String(state.timetable.pomodorosPerDay || 4);
  document.getElementById('select-dinner-slot').value = state.timetable.dinnerSlot || '18:30';

  const stats = getWeeklyTimetableStats(state);
  const summaryEl = document.getElementById('tt-weekly-summary');
  if (summaryEl) {
    const hrs = Math.floor(stats.totalMinutes / 60);
    const mins = stats.totalMinutes % 60;
    summaryEl.textContent = `${stats.completedSessions}/${stats.totalSessions} done · ${hrs}h ${mins}m/wk`;
  }

  const covBar = document.getElementById('gcse-coverage-bar');
  if (covBar) {
    covBar.innerHTML = state.gcseSubjects.map(subj => {
      const cnt = stats.subjectCounts[subj.id] || 0;
      const missing = stats.totalSessions > 0 && cnt === 0;
      return `
        <span class="cov-pill ${missing ? 'missing' : ''}">
          <span class="swatch" style="background:${escapeHtml(subj.color)}"></span>
          <span>${escapeHtml(subj.name)}</span>
          <span class="cov-count">${cnt}×25m</span>
        </span>
      `;
    }).join('');
  }

  const dayTabs = document.getElementById('mobile-day-tabs');
  if (dayTabs) {
    dayTabs.innerHTML = DAYS_OF_WEEK.map(day => {
      const isOff = day.key === state.timetable.dayOff;
      const active = ui.mobileDayKey === day.key;
      return `
        <button type="button"
          class="day-tab ${active ? 'active' : ''}"
          data-mobile-day="${day.key}"
          role="tab"
          aria-selected="${active}">
          <span>${day.short}</span>
          ${isOff ? '<span class="off-dot">OFF</span>' : ''}
        </button>
      `;
    }).join('');
  }

  renderScheduleGrid();
}

function getSubjectById(id) {
  return state.gcseSubjects.find(s => s.id === id) || null;
}

function renderSessionButton(dayKey, slotDef) {
  if (dayKey === state.timetable.dayOff) {
    return `<div class="session-card type-rest">Rest Day</div>`;
  }

  const entry = state.timetable.slots?.[dayKey]?.[slotDef.time];
  const slotKey = `${dayKey}_${slotDef.time}`;
  const isDone = !!state.timetable.completed?.[slotKey];

  if (!entry || entry.type === 'free') {
    return `
      <button type="button" class="session-card type-empty" data-open-slot="${dayKey}|${slotDef.time}">
        + Add 25m
      </button>
    `;
  }

  if (entry.type === 'break') {
    return `
      <button type="button" class="session-card type-break" data-open-slot="${dayKey}|${slotDef.time}">
        ${escapeHtml(entry.label || 'Dinner & Rest')}
      </button>
    `;
  }

  const subj = getSubjectById(entry.subjectId);
  const name = subj ? subj.name : entry.subjectId;
  const color = subj ? subj.color : '#167953';
  const note = entry.customNote || entry.topicTitle || '25m focused study';

  return `
    <button type="button"
      class="session-card type-study ${isDone ? 'is-done' : ''}"
      style="--slot-color:${escapeHtml(color)}"
      data-open-slot="${dayKey}|${slotDef.time}">
      <div class="session-top-row">
        <span class="session-subj">${escapeHtml(name)}</span>
        ${isDone ? '<span class="session-done-badge">✓</span>' : ''}
      </div>
      <span class="session-note">${escapeHtml(note)}</span>
    </button>
  `;
}

function renderScheduleGrid() {
  const container = document.getElementById('timetable-grid-container');
  if (!container) return;

  // Desktop 7-Day Week Grid
  let desktop = `<div class="week-grid">`;
  desktop += `<div class="wg-cell wg-head">Time<span class="wg-head-sub">25m slots</span></div>`;
  for (const d of DAYS_OF_WEEK) {
    const isOff = d.key === state.timetable.dayOff;
    desktop += `
      <div class="wg-cell wg-head ${isOff ? 'is-off' : ''}">
        <span>${d.label}</span>
        <span class="wg-head-sub">${isOff ? 'Mandatory Day Off' : d.isWeekend ? 'Weekend Study' : 'School Day'}</span>
      </div>
    `;
  }

  // Morning Band (School Mon-Fri)
  desktop += `
    <div class="wg-cell wg-time">
      <span class="wg-time-main">8:30–5:00</span>
      <span class="wg-time-sub">Daytime</span>
    </div>
  `;
  for (const d of DAYS_OF_WEEK) {
    if (d.key === state.timetable.dayOff) {
      desktop += `<div class="wg-cell wg-band band-rest">Rest &amp; Recharge</div>`;
    } else if (!d.isWeekend) {
      desktop += `<div class="wg-cell wg-band band-school">School &amp; Rest</div>`;
    } else {
      desktop += `<div class="wg-cell wg-band band-weekend">Free Morning</div>`;
    }
  }

  // Ten 25-Min Pomodoro Slots (5:00 PM – 10:00 PM)
  for (const slotDef of EVENING_SLOTS) {
    desktop += `
      <div class="wg-cell wg-time">
        <span class="wg-time-main">${formatSlotRange(slotDef)}</span>
        <span class="wg-time-sub">${slotDef.breakLabel}</span>
      </div>
    `;
    for (const d of DAYS_OF_WEEK) {
      desktop += `<div class="wg-cell">${renderSessionButton(d.key, slotDef)}</div>`;
    }
  }

  // 10:00 PM Bedtime Band
  desktop += `
    <div class="wg-cell wg-time">
      <span class="wg-time-main">10:00 PM</span>
      <span class="wg-time-sub">Sleep</span>
    </div>
  `;
  for (let i = 0; i < 7; i++) {
    desktop += `<div class="wg-cell wg-band band-bedtime">Bedtime</div>`;
  }
  desktop += `</div>`;

  // Mobile / Tablet Single-Day Timeline
  const activeDay = DAYS_OF_WEEK.find(d => d.key === ui.mobileDayKey) || DAYS_OF_WEEK[0];
  let mobile = `<div class="day-timeline">`;
  if (activeDay.key === state.timetable.dayOff) {
    mobile += `
      <div class="empty-box" style="background:var(--brand-soft);border-radius:var(--r-md);">
        <h4 style="color:var(--brand);">${activeDay.label} — Mandatory Day Off</h4>
        <p style="margin-bottom:0;">No revision today! Rest, recharge, and let your brain consolidate everything you've learnt.</p>
      </div>
    `;
  } else {
    mobile += `
      <div class="timeline-band ${activeDay.isWeekend ? 'band-weekend' : 'band-school'}">
        <span>8:30 AM – 5:00 PM</span>
        <span>${activeDay.isWeekend ? 'Weekend Free Time' : 'School & After-school Rest'}</span>
      </div>
    `;
    for (const slotDef of EVENING_SLOTS) {
      mobile += `
        <div class="timeline-row">
          <div class="timeline-time">
            <span class="wg-time-main">${format12h(slotDef.time)}</span>
            <span class="wg-time-sub">25m · ${slotDef.breakLabel}</span>
          </div>
          ${renderSessionButton(activeDay.key, slotDef)}
        </div>
      `;
    }
    mobile += `
      <div class="timeline-band band-bedtime">
        <span>10:00 PM</span>
        <span>Bedtime — Lights Out</span>
      </div>
    `;
  }
  mobile += `</div>`;

  container.innerHTML = desktop + mobile;
}

// ============================================================================
// MODALS: Profile/Share, Slot Detail & Editor, GCSE Subjects, Pomodoro Timer
// ============================================================================
function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('hidden');
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
  if (id === 'modal-timer') pauseTimer();
}

function openProfileModal() {
  syncProfileHeader();
  document.getElementById('input-share-url').value = encodeTutorShareUrl(state);
  openModal('modal-profile');
}

function openSlotModal(dayKey, time) {
  if (dayKey === state.timetable.dayOff) return;
  ui.editingSlot = { dayKey, time };
  const day = DAYS_OF_WEEK.find(d => d.key === dayKey);
  const slotDef = EVENING_SLOTS.find(s => s.time === time);
  const existing = state.timetable.slots?.[dayKey]?.[time] || null;
  const slotKey = `${dayKey}_${time}`;
  const isDone = !!state.timetable.completed?.[slotKey];

  document.getElementById('modal-slot-subtitle').textContent = `${day.label} · ${formatSlotRange(slotDef)} (25m Pomodoro)`;

  const quickBar = document.getElementById('slot-quick-actions');
  const completeBtn = document.getElementById('btn-slot-toggle-complete');
  if (existing && existing.type === 'study') {
    quickBar.classList.remove('hidden');
    completeBtn.textContent = isDone ? 'Completed ✓ (Undo)' : 'Mark Complete ✓';
  } else {
    quickBar.classList.add('hidden');
  }

  const typeSelect = document.getElementById('slot-type-select');
  const subjSelect = document.getElementById('slot-subject-select');
  const customNote = document.getElementById('slot-custom-note');
  const breakLabel = document.getElementById('slot-break-label');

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
  const subjId = document.getElementById('slot-subject-select').value;
  document.getElementById('slot-study-fields').classList.toggle('hidden', typeVal !== 'study');
  document.getElementById('slot-break-fields').classList.toggle('hidden', typeVal !== 'break');

  const isScience = ['biology', 'chemistry', 'physics'].includes(subjId);
  const topicGroup = document.getElementById('slot-science-topic-group');
  topicGroup.classList.toggle('hidden', !isScience);

  if (isScience) {
    const report = buildPriorityReport(state);
    const prioritized = report.ratedItems
      .filter(i => i.topic.subject === subjId)
      .map(i => ({ topic: i.topic, tag: `${i.rating}★` }));
    const unrated = report.unratedItems
      .filter(t => t.subject === subjId)
      .map(t => ({ topic: t, tag: 'Unrated' }));

    const select = document.getElementById('slot-topic-select');
    select.innerHTML = `<option value="">— General ${SCIENCE_SUBJECTS[subjId].name} revision —</option>` +
      [...prioritized, ...unrated].map(({ topic, tag }) =>
        `<option value="${escapeHtml(topic.id)}" ${topic.id === selectedTopicId ? 'selected' : ''}>[${tag}] ${escapeHtml(topic.id)} ${escapeHtml(topic.title)}</option>`
      ).join('');
  }
}

function renderSubjectsModal() {
  const activeList = document.getElementById('active-subjects-list');
  const suggestedList = document.getElementById('suggested-subjects-list');
  const activeIds = new Set(state.gcseSubjects.map(s => s.id));

  activeList.innerHTML = state.gcseSubjects.map(s => `
    <span class="subj-chip">
      <span class="swatch" style="background:${escapeHtml(s.color)}"></span>
      <span>${escapeHtml(s.name)}</span>
      ${s.isScience ? '' : `<button type="button" class="chip-del" data-remove-subject="${escapeHtml(s.id)}" aria-label="Remove ${escapeHtml(s.name)}">&times;</button>`}
    </span>
  `).join('');

  const remaining = SUGGESTED_GCSE_SUBJECTS.filter(s => !activeIds.has(s.id));
  suggestedList.innerHTML = remaining.length
    ? remaining.map(s => `<button type="button" class="sug-chip" data-add-suggested="${escapeHtml(s.id)}">+ ${escapeHtml(s.name)}</button>`).join('')
    : `<span style="font-size:13px;color:var(--ink-muted);">All common GCSE subjects added.</span>`;
}

// ============================================================================
// POMODORO TIMER
// ============================================================================
const RING_C = 2 * Math.PI * 80;

function openTimerForSlot(dayKey, time) {
  const day = DAYS_OF_WEEK.find(d => d.key === dayKey);
  const entry = state.timetable.slots?.[dayKey]?.[time];
  const subj = entry ? getSubjectById(entry.subjectId) : null;

  timer.slotKey = `${dayKey}_${time}`;
  timer.label = subj ? `${subj.name}${entry.topicTitle ? ' · ' + entry.topicTitle : ''}` : 'Pomodoro Session';
  document.getElementById('timer-session-meta').textContent = `${day.label} ${format12h(time)} · ${timer.label}`;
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
  document.getElementById('timer-phase-label').textContent = mode === 'focus' ? '25-Min Focus' : '5-Min Break';
  updateTimerDisplay();
}

function updateTimerDisplay() {
  const m = String(Math.floor(timer.remainingSeconds / 60)).padStart(2, '0');
  const s = String(timer.remainingSeconds % 60).padStart(2, '0');
  document.getElementById('timer-clock').textContent = `${m}:${s}`;
  const ring = document.getElementById('timer-ring-progress');
  ring.style.strokeDashoffset = String(RING_C * (1 - timer.remainingSeconds / timer.totalSeconds));
  ring.style.stroke = timer.mode === 'focus' ? 'var(--brand)' : 'var(--chem)';
  document.getElementById('btn-timer-toggle').textContent = timer.running
    ? 'Pause'
    : (timer.remainingSeconds < timer.totalSeconds ? 'Resume' : (timer.mode === 'focus' ? 'Start Focus' : 'Start Break'));
}

function playChime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + i * 0.16 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.16 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.16);
      osc.stop(ctx.currentTime + i * 0.16 + 0.48);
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
        playChime();
        if (timer.mode === 'focus') {
          if (timer.slotKey) {
            state.timetable.completed[timer.slotKey] = true;
            persistAndRender();
          }
          showToast('25 minutes done! Take a 5-minute break.');
          setTimerMode('break');
        } else {
          showToast('Break over — ready for your next Pomodoro!');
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
// Event Wiring
// ============================================================================
function bindEvents() {
  // Navigation
  document.querySelectorAll('.nav-tab, .mobile-nav-btn').forEach(btn => {
    btn.addEventListener('click', () => setActiveView(btn.dataset.view));
  });

  // Profile / Settings & Share Modal
  document.getElementById('btn-open-profile').addEventListener('click', openProfileModal);
  document.getElementById('btn-share-from-priorities').addEventListener('click', openProfileModal);

  document.getElementById('input-student-name').addEventListener('input', e => {
    state.studentName = e.target.value;
    syncProfileHeader();
    document.getElementById('input-share-url').value = encodeTutorShareUrl(state);
    persistAndRender(false);
  });

  document.querySelectorAll('[data-tier]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.tier = btn.dataset.tier;
      document.getElementById('input-share-url').value = encodeTutorShareUrl(state);
      persistAndRender();
      showToast(`Switched to ${state.tier === 'foundation' ? 'Foundation' : 'Higher'} Tier`);
    });
  });

  // Snapshot Banner
  document.getElementById('btn-import-snapshot').addEventListener('click', () => {
    isTutorSnapshotMode = false;
    personalBackupState = null;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    document.getElementById('tutor-snapshot-banner').classList.add('hidden');
    persistAndRender();
    showToast('Saved snapshot to this device.');
  });

  document.getElementById('btn-exit-snapshot').addEventListener('click', () => {
    state = personalBackupState || loadState();
    isTutorSnapshotMode = false;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    document.getElementById('tutor-snapshot-banner').classList.add('hidden');
    renderApp();
    showToast('Returned to your plan.');
  });

  // Checklist Search & Quick Filter Pills
  document.getElementById('input-topic-search').addEventListener('input', e => {
    ui.searchQuery = e.target.value;
    renderChecklist();
  });

  document.querySelectorAll('[data-filter-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.filterMode = btn.dataset.filterMode;
      document.querySelectorAll('[data-filter-mode]').forEach(b => b.classList.toggle('active', b === btn));
      renderChecklist();
    });
  });

  // Priorities Filter Pills & Actions
  document.querySelectorAll('[data-psubj]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.prioritySubject = btn.dataset.psubj;
      document.querySelectorAll('[data-psubj]').forEach(b => b.classList.toggle('active', b === btn));
      renderPrioritiesView();
    });
  });

  document.querySelectorAll('[data-pband]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.priorityBand = btn.dataset.pband;
      document.querySelectorAll('[data-pband]').forEach(b => b.classList.toggle('active', b === btn));
      renderPrioritiesView();
    });
  });

  document.getElementById('btn-print-report').addEventListener('click', () => window.print());

  document.getElementById('btn-sync-to-timetable').addEventListener('click', () => {
    if (!state.timetable.dayOff) {
      setActiveView('timetable');
      showToast('Pick Saturday or Sunday off first to generate your timetable.');
      return;
    }
    state.timetable.slots = generateSmartTimetable(state);
    persistAndRender();
    setActiveView('timetable');
    showToast('Timetable filled with your top-priority Science topics!');
  });

  // Timetable Mandatory Day Off & Settings
  document.querySelectorAll('[data-dayoff]').forEach(btn => {
    btn.addEventListener('click', () => {
      const chosen = btn.dataset.dayoff;
      const had = !!state.timetable.dayOff;
      state.timetable.dayOff = chosen;
      if (state.timetable.slots[chosen]) state.timetable.slots[chosen] = {};
      const stats = getWeeklyTimetableStats(state);
      if (!had || stats.totalSessions === 0) {
        state.timetable.slots = generateSmartTimetable(state);
      }
      persistAndRender();
      showToast(`${chosen === 'sat' ? 'Saturday' : 'Sunday'} locked as your weekly day off.`);
    });
  });

  document.getElementById('select-pomodoros-per-day').addEventListener('change', e => {
    state.timetable.pomodorosPerDay = Number(e.target.value);
    persistAndRender(false);
  });

  document.getElementById('select-dinner-slot').addEventListener('change', e => {
    state.timetable.dinnerSlot = e.target.value;
    persistAndRender(false);
  });

  document.getElementById('btn-auto-generate').addEventListener('click', () => {
    if (!state.timetable.dayOff) return;
    state.timetable.slots = generateSmartTimetable(state);
    persistAndRender();
    showToast('Timetable built for all your GCSE subjects!');
  });

  document.getElementById('btn-reset-completed').addEventListener('click', () => {
    state.timetable.completed = {};
    persistAndRender();
    showToast('Completed ticks reset.');
  });

  document.getElementById('btn-clear-timetable').addEventListener('click', () => {
    state.timetable.slots = {};
    state.timetable.completed = {};
    persistAndRender();
    showToast('Schedule cleared.');
  });

  // GCSE Subjects Modal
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
    state.gcseSubjects.push({ id, name, color: pickSubjectColor(state.gcseSubjects.length), isScience: false });
    input.value = '';
    persistAndRender();
    renderSubjectsModal();
    showToast(`Added ${name}.`);
  });

  // Slot Modal Quick Actions & Editor Form
  document.getElementById('btn-slot-launch-timer').addEventListener('click', () => {
    if (!ui.editingSlot) return;
    const { dayKey, time } = ui.editingSlot;
    closeModal('modal-slot');
    openTimerForSlot(dayKey, time);
  });

  document.getElementById('btn-slot-toggle-complete').addEventListener('click', () => {
    if (!ui.editingSlot) return;
    const key = `${ui.editingSlot.dayKey}_${ui.editingSlot.time}`;
    state.timetable.completed[key] = !state.timetable.completed[key];
    persistAndRender();
    closeModal('modal-slot');
    showToast(state.timetable.completed[key] ? 'Pomodoro marked complete!' : 'Marked incomplete.');
  });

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
      const topic = topicId ? ALL_TOPICS.find(t => t.id === topicId) : null;
      state.timetable.slots[dayKey][time] = {
        type: 'study',
        subjectId,
        topicId: topic ? topic.id : '',
        topicTitle: topic ? `${topic.id} ${topic.title}` : '',
        customNote
      };
    }

    closeModal('modal-slot');
    persistAndRender();
    showToast('Session updated.');
  });

  // Pomodoro Timer Controls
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
    showToast('Pomodoro completed!');
  });

  // Copy Tutor Share Link & Backup Import/Export
  document.getElementById('btn-copy-share-url').addEventListener('click', async () => {
    const input = document.getElementById('input-share-url');
    try {
      await navigator.clipboard.writeText(input.value);
      showToast('Tutor link copied!');
    } catch (_) {
      input.select();
      document.execCommand('copy');
      showToast('Tutor link copied!');
    }
  });

  document.getElementById('btn-export-json').addEventListener('click', () => {
    exportStateJson(state);
    showToast('Backup downloaded.');
  });

  document.getElementById('input-import-json').addEventListener('change', e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(reader.result);
        if (!imported || typeof imported !== 'object') throw new Error('Invalid');
        state = {
          ...state,
          ...imported,
          ratings: imported.ratings || {},
          pinned: imported.pinned || {},
          gcseSubjects: Array.isArray(imported.gcseSubjects) && imported.gcseSubjects.length ? imported.gcseSubjects : state.gcseSubjects,
          timetable: { ...state.timetable, ...(imported.timetable || {}) }
        };
        persistAndRender();
        closeModal('modal-profile');
        showToast('Backup restored!');
      } catch (_) {
        showToast('Invalid backup file.');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  // Modal Close Handlers
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach(b => {
    b.addEventListener('click', e => { if (e.target === b) closeModal(b.id); });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach(m => closeModal(m.id));
    }
  });

  // Delegated Dynamic Interactions
  document.addEventListener('click', e => {
    // 1. Switch Subject Tab (Biology / Chemistry / Physics)
    const subjTab = e.target.closest('[data-select-subject]');
    if (subjTab) {
      ui.activeSubject = subjTab.dataset.selectSubject;
      renderSubjectTabs();
      renderChecklist();
      return;
    }

    // 2. Rate Topic (0★ – 3★) with automatic date recording & 15-day self-assessment tracking
    const rateBtn = e.target.closest('[data-rate-topic]');
    if (rateBtn) {
      const id = rateBtn.dataset.rateTopic;
      const val = Number(rateBtn.dataset.rateValue);
      const wasDue = getTopicReviewMeta(id, state).isDueForReview;
      const result = recordTopicRating(state, id, val);
      persistAndRender();
      if (wasDue && result.prevRating !== null && val > result.prevRating) {
        showToast(`Great progress! Improved ${result.prevRating}★ → ${val}★ · Next check-in in ${REVIEW_INTERVAL_DAYS} days.`);
      } else if (wasDue) {
        showToast(`Self-assessment logged for today · Next check-in in ${REVIEW_INTERVAL_DAYS} days.`);
      }
      return;
    }

    // 3. Expand / Collapse Unit Card
    const unitBtn = e.target.closest('[data-toggle-unit]');
    if (unitBtn) {
      const uid = unitBtn.dataset.toggleUnit;
      if (ui.expandedUnits.has(uid)) ui.expandedUnits.delete(uid);
      else ui.expandedUnits.add(uid);
      renderChecklist();
      return;
    }

    // 4. Pin Topic to #1
    const pinBtn = e.target.closest('[data-pin-topic]');
    if (pinBtn) {
      const tid = pinBtn.dataset.pinTopic;
      state.pinned[tid] = !state.pinned[tid];
      persistAndRender();
      showToast(state.pinned[tid] ? 'Pinned to #1 priority' : 'Unpinned');
      return;
    }

    // 5. Jump from Weakest Chapters straight to that Unit
    const jumpUnit = e.target.closest('[data-jump-unit]');
    if (jumpUnit) {
      const [subj, uid] = jumpUnit.dataset.jumpUnit.split('|');
      ui.activeSubject = subj;
      ui.filterMode = 'all';
      ui.searchQuery = '';
      document.getElementById('input-topic-search').value = '';
      document.querySelectorAll('[data-filter-mode]').forEach(b => b.classList.toggle('active', b.dataset.filterMode === 'all'));
      ui.expandedUnits.add(uid);
      setActiveView('checklist');
      requestAnimationFrame(() => {
        const el = document.getElementById(`unit-${uid.replace(/\./g, '-')}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return;
    }

    // 6. Helper Reset / Jump Buttons
    if (e.target.closest('#btn-review-due-now')) {
      setActiveView('priorities');
      return;
    }

    if (e.target.closest('#btn-reset-checklist-filters')) {
      ui.filterMode = 'all';
      ui.searchQuery = '';
      document.getElementById('input-topic-search').value = '';
      document.querySelectorAll('[data-filter-mode]').forEach(b => b.classList.toggle('active', b.dataset.filterMode === 'all'));
      renderChecklist();
      return;
    }

    if (e.target.closest('#btn-jump-unrated')) {
      ui.filterMode = 'unrated';
      document.querySelectorAll('[data-filter-mode]').forEach(b => b.classList.toggle('active', b.dataset.filterMode === 'unrated'));
      setActiveView('checklist');
      return;
    }

    if (e.target.closest('#btn-go-checklist')) {
      setActiveView('checklist');
      return;
    }

    // 7. Mobile Timetable Day Tab
    const dayTab = e.target.closest('[data-mobile-day]');
    if (dayTab) {
      ui.mobileDayKey = dayTab.dataset.mobileDay;
      renderTimetableView();
      return;
    }

    // 8. Open Timetable Session Modal (Timer + Tick + Edit)
    const slotBtn = e.target.closest('[data-open-slot]');
    if (slotBtn) {
      const [dayKey, time] = slotBtn.dataset.openSlot.split('|');
      openSlotModal(dayKey, time);
      return;
    }

    // 9. Remove / Add GCSE Subject
    const delSubj = e.target.closest('[data-remove-subject]');
    if (delSubj) {
      const id = delSubj.dataset.removeSubject;
      state.gcseSubjects = state.gcseSubjects.filter(s => s.id !== id);
      persistAndRender();
      renderSubjectsModal();
      return;
    }

    const addSug = e.target.closest('[data-add-suggested]');
    if (addSug) {
      const found = SUGGESTED_GCSE_SUBJECTS.find(s => s.id === addSug.dataset.addSuggested);
      if (found && !state.gcseSubjects.some(s => s.id === found.id)) {
        state.gcseSubjects.push({ ...found, isScience: false });
        persistAndRender();
        renderSubjectsModal();
      }
    }
  });
}

init();
