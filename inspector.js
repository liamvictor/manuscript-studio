/**
 * inspector.js - Document Inspector (Synopsis, Status, Stats) & Word-Count Goals
 * Surfaces metadata already persisted in IndexedDB and YAML front matter
 * (item.synopsis, item.status, project.settings.target_words).
 */

import { calculateWordCount, calculateStats } from './editor.js';

export const DOCUMENT_STATUSES = [
  { value: 'Draft', label: 'Draft', tone: 'draft' },
  { value: 'Outline', label: 'Outline', tone: 'outline' },
  { value: 'First Revision', label: 'First Revision', tone: 'revision' },
  { value: 'Second Revision', label: 'Second Revision', tone: 'revision' },
  { value: 'Final', label: 'Final', tone: 'final' },
  { value: 'Notes', label: 'Notes', tone: 'notes' }
];

export function getStatusMeta(status = 'Draft') {
  const match = DOCUMENT_STATUSES.find(
    s => s.value.toLowerCase() === String(status || 'Draft').trim().toLowerCase()
  );
  if (match) return match;
  return {
    value: status || 'Draft',
    label: status || 'Draft',
    tone: 'custom'
  };
}

/**
 * Calculate goal completion percentage and remaining words safely.
 */
export function calculateGoalProgress(currentWords = 0, targetWords = 50000) {
  const current = Math.max(0, Math.round(Number(currentWords) || 0));
  const target = Math.max(0, Math.round(Number(targetWords) || 0));
  if (target <= 0) {
    return {
      currentWords: current,
      targetWords: 0,
      percent: 0,
      remaining: 0,
      isComplete: false
    };
  }
  const rawPercent = Math.round((current / target) * 100);
  return {
    currentWords: current,
    targetWords: target,
    percent: Math.min(100, Math.max(0, rawPercent)),
    rawPercent,
    remaining: Math.max(0, target - current),
    isComplete: current >= target
  };
}

/**
 * Calculate net words written in the active writing session.
 */
export function calculateSessionProgress(currentWords = 0, sessionStartWords = 0, sessionTarget = 1000) {
  const delta = Math.round((Number(currentWords) || 0) - (Number(sessionStartWords) || 0));
  const positiveDelta = Math.max(0, delta);
  const progress = calculateGoalProgress(positiveDelta, sessionTarget);
  return {
    delta,
    positiveDelta,
    sessionTarget: Math.max(0, Math.round(Number(sessionTarget) || 0)),
    percent: progress.percent,
    isComplete: progress.isComplete
  };
}

/**
 * Count Manuscript documents grouped by status.
 */
export function summariseProjectStatuses(items = []) {
  const counts = new Map();
  const docs = items.filter(i => i.root_type === 'manuscript' && i.type === 'document');
  for (const doc of docs) {
    const label = getStatusMeta(doc.status || 'Draft').label;
    counts.set(label, (counts.get(label) || 0) + 1);
  }

  // Order according to DOCUMENT_STATUSES, followed by any custom statuses
  const ordered = [];
  const seen = new Set();
  for (const def of DOCUMENT_STATUSES) {
    if (counts.has(def.label)) {
      ordered.push({ label: def.label, tone: def.tone, count: counts.get(def.label) });
      seen.add(def.label);
    }
  }
  for (const [label, count] of counts.entries()) {
    if (!seen.has(label)) {
      ordered.push({ label, tone: 'custom', count });
    }
  }
  return {
    totalDocuments: docs.length,
    breakdown: ordered
  };
}

function countParagraphs(md = '') {
  const blocks = String(md || '')
    .split(/\n\s*\n/)
    .map(b => b.trim())
    .filter(Boolean);
  return blocks.length;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// -------------------------------------------------------------
// Inspector Sidebar UI Controller
// -------------------------------------------------------------

export class InspectorController {
  constructor({
    sidebarEl,
    onUpdateItemMeta,
    onUpdateProjectTargets,
    onTakeSnapshot = null,
    onCompareSnapshot = null,
    onDeleteSnapshot = null,
    onOpenProjectSnapshots = null
  }) {
    this.sidebarEl = sidebarEl;
    this.onUpdateItemMeta = onUpdateItemMeta;
    this.onUpdateProjectTargets = onUpdateProjectTargets;
    this.onTakeSnapshot = onTakeSnapshot;
    this.onCompareSnapshot = onCompareSnapshot;
    this.onDeleteSnapshot = onDeleteSnapshot;
    this.onOpenProjectSnapshots = onOpenProjectSnapshots;

    this.activeItem = null;
    this.activeGuideTitle = null;
    this.project = null;
    this.allItems = [];
    this.activeSnapshots = [];
    this.sessionStartWordsByProject = new Map();
    this.synopsisSaveTimer = null;

    this.bindStaticElements();
  }

  bindStaticElements() {
    if (!this.sidebarEl) return;

    this.itemSectionEl = this.sidebarEl.querySelector('#inspector-item-section');
    this.itemTitleEl = this.sidebarEl.querySelector('#inspector-item-title');
    this.itemTypeBadgeEl = this.sidebarEl.querySelector('#inspector-item-type');
    this.statusSelectEl = this.sidebarEl.querySelector('#inspector-status-select');
    this.synopsisInputEl = this.sidebarEl.querySelector('#inspector-synopsis-input');
    this.itemStatsGridEl = this.sidebarEl.querySelector('#inspector-item-stats');
    this.readonlyHintEl = this.sidebarEl.querySelector('#inspector-readonly-hint');

    this.targetInputEl = this.sidebarEl.querySelector('#inspector-target-words');
    this.targetBarFillEl = this.sidebarEl.querySelector('#inspector-target-bar-fill');
    this.targetSummaryEl = this.sidebarEl.querySelector('#inspector-target-summary');

    this.sessionTargetInputEl = this.sidebarEl.querySelector('#inspector-session-target');
    this.sessionBarFillEl = this.sidebarEl.querySelector('#inspector-session-bar-fill');
    this.sessionSummaryEl = this.sidebarEl.querySelector('#inspector-session-summary');
    this.resetSessionBtn = this.sidebarEl.querySelector('#btn-reset-session-goal');

    this.statusBreakdownEl = this.sidebarEl.querySelector('#inspector-status-breakdown');

    this.snapshotNoteInput = this.sidebarEl.querySelector('#inspector-snapshot-note');
    this.btnTakeSnapshot = this.sidebarEl.querySelector('#btn-take-snapshot');
    this.btnProjectSnapshots = this.sidebarEl.querySelector('#btn-project-snapshots');
    this.snapshotsListEl = this.sidebarEl.querySelector('#inspector-snapshots-list');

    if (this.btnTakeSnapshot) {
      this.btnTakeSnapshot.addEventListener('click', () => {
        if (!this.activeItem || this.activeItem.type !== 'document' || !this.onTakeSnapshot) return;
        const note = this.snapshotNoteInput ? this.snapshotNoteInput.value.trim() : '';
        if (this.snapshotNoteInput) this.snapshotNoteInput.value = '';
        this.onTakeSnapshot(this.activeItem, note);
      });
    }

    if (this.btnProjectSnapshots) {
      this.btnProjectSnapshots.addEventListener('click', () => {
        if (this.onOpenProjectSnapshots) this.onOpenProjectSnapshots();
      });
    }

    if (this.statusSelectEl) {
      this.statusSelectEl.addEventListener('change', () => {
        if (!this.activeItem) return;
        const nextStatus = this.statusSelectEl.value;
        this.activeItem.status = nextStatus;
        if (this.onUpdateItemMeta) {
          this.onUpdateItemMeta(this.activeItem, { status: nextStatus });
        }
      });
    }

    if (this.synopsisInputEl) {
      this.synopsisInputEl.addEventListener('input', () => {
        if (!this.activeItem) return;
        const nextSynopsis = this.synopsisInputEl.value;
        this.activeItem.synopsis = nextSynopsis;
        if (this.synopsisSaveTimer) clearTimeout(this.synopsisSaveTimer);
        this.synopsisSaveTimer = setTimeout(() => {
          this.synopsisSaveTimer = null;
          if (this.activeItem && this.onUpdateItemMeta) {
            this.onUpdateItemMeta(this.activeItem, { synopsis: this.activeItem.synopsis });
          }
        }, 450);
      });
    }

    const commitTargets = () => {
      if (!this.project || !this.onUpdateProjectTargets) return;
      const targetWords = Math.max(0, parseInt(this.targetInputEl?.value || '0', 10) || 0);
      const sessionTarget = Math.max(0, parseInt(this.sessionTargetInputEl?.value || '0', 10) || 0);
      this.onUpdateProjectTargets({ targetWords, sessionTarget });
    };

    this.targetInputEl?.addEventListener('change', commitTargets);
    this.sessionTargetInputEl?.addEventListener('change', commitTargets);

    this.resetSessionBtn?.addEventListener('click', () => {
      if (!this.project) return;
      const total = this.getTotalManuscriptWords();
      this.sessionStartWordsByProject.set(this.project.id, total);
      this.renderGoals();
    });
  }

  getTotalManuscriptWords() {
    return this.allItems
      .filter(i => i.root_type === 'manuscript' && i.type === 'document')
      .reduce((acc, doc) => acc + calculateWordCount(doc.content || ''), 0);
  }

  setProjectContext(project, allItems) {
    const projectChanged = !this.project || (project && this.project.id !== project.id);
    this.project = project;
    this.allItems = allItems || [];

    if (project && (projectChanged || !this.sessionStartWordsByProject.has(project.id))) {
      this.sessionStartWordsByProject.set(project.id, this.getTotalManuscriptWords());
    }

    if (this.activeItem) {
      const fresh = this.allItems.find(i => i.id === this.activeItem.id);
      if (fresh) this.activeItem = fresh;
    }

    this.renderGoals();
    this.renderItemStatsOnly();
    this.updateSnapshotControlsState();
  }

  updateSnapshotControlsState() {
    const canSnap = Boolean(this.activeItem && this.activeItem.type === 'document' && !this.activeGuideTitle);
    if (this.btnTakeSnapshot) this.btnTakeSnapshot.disabled = !canSnap;
    if (this.snapshotNoteInput) {
      this.snapshotNoteInput.disabled = !canSnap;
      this.snapshotNoteInput.placeholder = canSnap
        ? 'Optional label (e.g. Before rewrite)…'
        : 'Select a page to take a snapshot';
    }
  }

  setSnapshots(snapshots = []) {
    this.activeSnapshots = snapshots || [];
    this.updateSnapshotControlsState();
    if (!this.snapshotsListEl) return;

    if (!this.activeItem || this.activeItem.type !== 'document' || this.activeGuideTitle) {
      this.snapshotsListEl.innerHTML = '<span class="inspector-muted">Select an individual page to manage its snapshots, or click All Backups.</span>';
      return;
    }

    if (this.activeSnapshots.length === 0) {
      this.snapshotsListEl.innerHTML = '<span class="inspector-muted">No snapshots for this page yet.</span>';
      return;
    }

    this.snapshotsListEl.innerHTML = this.activeSnapshots
      .map(snap => {
        const words = calculateWordCount(snap.content || '');
        const when = new Date(snap.created_at).toLocaleString('en-GB', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit'
        });
        const label = snap.note || 'Snapshot';
        return `
          <div class="snapshot-row">
            <div class="snapshot-row-top">
              <span class="snapshot-note" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
              <div class="snapshot-actions">
                <button type="button" class="navigator-item-action-btn" data-snap-compare="${escapeHtml(snap.id)}" title="Compare &amp; restore">Diff</button>
                <button type="button" class="navigator-item-action-btn" data-snap-delete="${escapeHtml(snap.id)}" title="Delete snapshot">✕</button>
              </div>
            </div>
            <div class="snapshot-meta">${escapeHtml(when)} · ${words.toLocaleString('en-GB')} words</div>
          </div>
        `;
      })
      .join('');

    this.snapshotsListEl.querySelectorAll('[data-snap-compare]').forEach(btn => {
      btn.addEventListener('click', () => {
        const snapId = btn.getAttribute('data-snap-compare');
        const snap = this.activeSnapshots.find(s => s.id === snapId);
        if (snap && this.onCompareSnapshot) this.onCompareSnapshot(snap);
      });
    });

    this.snapshotsListEl.querySelectorAll('[data-snap-delete]').forEach(btn => {
      btn.addEventListener('click', () => {
        const snapId = btn.getAttribute('data-snap-delete');
        const snap = this.activeSnapshots.find(s => s.id === snapId);
        if (snap && this.onDeleteSnapshot) this.onDeleteSnapshot(snap);
      });
    });
  }

  setActiveItem(item, { guideTitle = null } = {}) {
    // Flush any pending synopsis debounce before switching items
    if (this.synopsisSaveTimer && this.activeItem && this.onUpdateItemMeta) {
      clearTimeout(this.synopsisSaveTimer);
      this.synopsisSaveTimer = null;
      this.onUpdateItemMeta(this.activeItem, { synopsis: this.activeItem.synopsis });
    }

    this.activeItem = item || null;
    this.activeGuideTitle = guideTitle;
    this.renderItem();
  }

  renderItem() {
    if (!this.sidebarEl) return;

    if (this.activeGuideTitle) {
      if (this.itemTitleEl) this.itemTitleEl.textContent = this.activeGuideTitle;
      if (this.itemTypeBadgeEl) this.itemTypeBadgeEl.textContent = 'Built-In Guide';
      if (this.readonlyHintEl) {
        this.readonlyHintEl.style.display = 'block';
        this.readonlyHintEl.textContent = 'Studio Guides are read-only reference manuals and do not affect your book’s word count or metadata.';
      }
      if (this.statusSelectEl) this.statusSelectEl.disabled = true;
      if (this.synopsisInputEl) {
        this.synopsisInputEl.value = '';
        this.synopsisInputEl.disabled = true;
        this.synopsisInputEl.placeholder = 'Read-only Studio Guide';
      }
      if (this.itemStatsGridEl) this.itemStatsGridEl.innerHTML = '';
      this.setSnapshots([]);
      return;
    }

    if (!this.activeItem) {
      if (this.itemTitleEl) this.itemTitleEl.textContent = 'No page selected';
      if (this.itemTypeBadgeEl) this.itemTypeBadgeEl.textContent = '—';
      if (this.readonlyHintEl) this.readonlyHintEl.style.display = 'none';
      if (this.statusSelectEl) this.statusSelectEl.disabled = true;
      if (this.synopsisInputEl) {
        this.synopsisInputEl.value = '';
        this.synopsisInputEl.disabled = true;
        this.synopsisInputEl.placeholder = 'Select a page to edit its synopsis…';
      }
      if (this.itemStatsGridEl) this.itemStatsGridEl.innerHTML = '';
      this.setSnapshots([]);
      return;
    }

    if (this.readonlyHintEl) this.readonlyHintEl.style.display = 'none';
    if (this.itemTitleEl) this.itemTitleEl.textContent = this.activeItem.title || 'Untitled';

    const rootName = this.activeItem.root_type === 'reference'
      ? 'Reference'
      : (this.activeItem.root_type === 'rubbish' ? 'Rubbish' : 'Manuscript');
    const kindName = this.activeItem.type === 'folder' ? 'Folder' : 'Page';
    if (this.itemTypeBadgeEl) {
      this.itemTypeBadgeEl.textContent = `${rootName} · ${kindName}`;
    }

    if (this.statusSelectEl) {
      this.statusSelectEl.disabled = false;
      const currentStatus = this.activeItem.status || 'Draft';
      // Ensure custom status values are selectable
      const hasOption = Array.from(this.statusSelectEl.options).some(opt => opt.value === currentStatus);
      if (!hasOption) {
        const opt = document.createElement('option');
        opt.value = currentStatus;
        opt.textContent = currentStatus;
        this.statusSelectEl.appendChild(opt);
      }
      this.statusSelectEl.value = currentStatus;
    }

    if (this.synopsisInputEl) {
      this.synopsisInputEl.disabled = false;
      this.synopsisInputEl.placeholder = 'Brief summary, beat notes, or reminders for this page…';
      if (document.activeElement !== this.synopsisInputEl) {
        this.synopsisInputEl.value = this.activeItem.synopsis || '';
      }
    }

    this.renderItemStatsOnly();
    this.updateSnapshotControlsState();
  }

  updateSnapshotControlsState() {
    const canSnap = Boolean(this.activeItem && this.activeItem.type === 'document' && !this.activeGuideTitle);
    if (this.btnTakeSnapshot) this.btnTakeSnapshot.disabled = !canSnap;
    if (this.snapshotNoteInput) {
      this.snapshotNoteInput.disabled = !canSnap;
      this.snapshotNoteInput.placeholder = canSnap
        ? 'Optional label (e.g. Before rewrite)…'
        : 'Select a page to take a snapshot';
    }
  }

  setSnapshots(snapshots = []) {
    this.activeSnapshots = snapshots || [];
    this.updateSnapshotControlsState();
    if (!this.snapshotsListEl) return;

    if (!this.activeItem || this.activeItem.type !== 'document' || this.activeGuideTitle) {
      this.snapshotsListEl.innerHTML = '<span class="inspector-muted">Select an individual page to manage its snapshots, or click All Backups.</span>';
      return;
    }

    if (this.activeSnapshots.length === 0) {
      this.snapshotsListEl.innerHTML = '<span class="inspector-muted">No snapshots for this page yet.</span>';
      return;
    }

    this.snapshotsListEl.innerHTML = this.activeSnapshots
      .map(snap => {
        const words = calculateWordCount(snap.content || '');
        const when = new Date(snap.created_at).toLocaleString('en-GB', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit'
        });
        const label = snap.note || 'Snapshot';
        return `
          <div class="snapshot-row">
            <div class="snapshot-row-top">
              <span class="snapshot-note" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
              <div class="snapshot-actions">
                <button type="button" class="navigator-item-action-btn" data-snap-compare="${escapeHtml(snap.id)}" title="Compare &amp; restore">Diff</button>
                <button type="button" class="navigator-item-action-btn" data-snap-delete="${escapeHtml(snap.id)}" title="Delete snapshot">✕</button>
              </div>
            </div>
            <div class="snapshot-meta">${escapeHtml(when)} · ${words.toLocaleString('en-GB')} words</div>
          </div>
        `;
      })
      .join('');

    this.snapshotsListEl.querySelectorAll('[data-snap-compare]').forEach(btn => {
      btn.addEventListener('click', () => {
        const snapId = btn.getAttribute('data-snap-compare');
        const snap = this.activeSnapshots.find(s => s.id === snapId);
        if (snap && this.onCompareSnapshot) this.onCompareSnapshot(snap);
      });
    });

    this.snapshotsListEl.querySelectorAll('[data-snap-delete]').forEach(btn => {
      btn.addEventListener('click', () => {
        const snapId = btn.getAttribute('data-snap-delete');
        const snap = this.activeSnapshots.find(s => s.id === snapId);
        if (snap && this.onDeleteSnapshot) this.onDeleteSnapshot(snap);
      });
    });
  }

  renderItemStatsOnly() {
    if (!this.itemStatsGridEl || !this.activeItem) return;

    let contentForStats = this.activeItem.content || '';
    if (this.activeItem.type === 'folder') {
      // Aggregate descendant documents for folders
      const collectText = (parentId) => {
        const children = this.allItems.filter(
          i => i.parent_id === parentId && i.root_type === this.activeItem.root_type
        );
        return children
          .map(c => (c.type === 'folder' ? collectText(c.id) : (c.content || '')))
          .join('\n\n');
      };
      contentForStats = collectText(this.activeItem.id);
    }

    const stats = calculateStats(contentForStats);
    const paragraphs = countParagraphs(contentForStats);
    const updatedStr = this.activeItem.updated_at
      ? new Date(this.activeItem.updated_at).toLocaleString('en-GB', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit'
        })
      : '—';

    this.itemStatsGridEl.innerHTML = `
      <div class="inspector-stat-box">
        <span class="inspector-stat-val">${stats.words.toLocaleString('en-GB')}</span>
        <span class="inspector-stat-label">Words</span>
      </div>
      <div class="inspector-stat-box">
        <span class="inspector-stat-val">${stats.characters.toLocaleString('en-GB')}</span>
        <span class="inspector-stat-label">Characters</span>
      </div>
      <div class="inspector-stat-box">
        <span class="inspector-stat-val">${paragraphs.toLocaleString('en-GB')}</span>
        <span class="inspector-stat-label">Paragraphs</span>
      </div>
      <div class="inspector-stat-box">
        <span class="inspector-stat-val">${stats.readingTimeMinutes} min</span>
        <span class="inspector-stat-label">Read time</span>
      </div>
      <div class="inspector-updated-row">Last edited: ${escapeHtml(updatedStr)}</div>
    `;
  }

  renderGoals(liveTotalWordsOverride = null) {
    if (!this.sidebarEl || !this.project) return null;

    const totalWords = typeof liveTotalWordsOverride === 'number'
      ? liveTotalWordsOverride
      : this.getTotalManuscriptWords();

    const targetWords = this.project.settings?.target_words ?? 50000;
    const sessionTarget = this.project.settings?.session_target_words ?? 1000;
    const sessionStart = this.sessionStartWordsByProject.get(this.project.id) ?? totalWords;

    const msGoal = calculateGoalProgress(totalWords, targetWords);
    const sessGoal = calculateSessionProgress(totalWords, sessionStart, sessionTarget);

    if (this.targetInputEl && document.activeElement !== this.targetInputEl) {
      this.targetInputEl.value = String(targetWords);
    }
    if (this.targetBarFillEl) {
      this.targetBarFillEl.style.width = `${msGoal.percent}%`;
      this.targetBarFillEl.classList.toggle('complete', msGoal.isComplete);
    }
    if (this.targetSummaryEl) {
      if (targetWords > 0) {
        this.targetSummaryEl.textContent = msGoal.isComplete
          ? `${totalWords.toLocaleString('en-GB')} / ${targetWords.toLocaleString('en-GB')} words (${msGoal.rawPercent}% · Goal reached!)`
          : `${totalWords.toLocaleString('en-GB')} / ${targetWords.toLocaleString('en-GB')} words (${msGoal.percent}% · ${msGoal.remaining.toLocaleString('en-GB')} to go)`;
      } else {
        this.targetSummaryEl.textContent = `${totalWords.toLocaleString('en-GB')} words (no target set)`;
      }
    }

    if (this.sessionTargetInputEl && document.activeElement !== this.sessionTargetInputEl) {
      this.sessionTargetInputEl.value = String(sessionTarget);
    }
    if (this.sessionBarFillEl) {
      this.sessionBarFillEl.style.width = `${sessGoal.percent}%`;
      this.sessionBarFillEl.classList.toggle('complete', sessGoal.isComplete);
    }
    if (this.sessionSummaryEl) {
      const sign = sessGoal.delta >= 0 ? '+' : '';
      this.sessionSummaryEl.textContent = sessionTarget > 0
        ? `${sign}${sessGoal.delta.toLocaleString('en-GB')} words this session (${sessGoal.percent}% of ${sessionTarget.toLocaleString('en-GB')})`
        : `${sign}${sessGoal.delta.toLocaleString('en-GB')} words this session`;
    }

    if (this.statusBreakdownEl) {
      const summary = summariseProjectStatuses(this.allItems);
      if (summary.totalDocuments === 0) {
        this.statusBreakdownEl.innerHTML = '<span class="inspector-muted">No manuscript pages yet.</span>';
      } else {
        this.statusBreakdownEl.innerHTML = summary.breakdown
          .map(
            s => `
              <span class="status-pill status-tone-${escapeHtml(s.tone)}">
                <span class="status-dot status-tone-${escapeHtml(s.tone)}"></span>
                ${escapeHtml(s.label)}: <strong>${s.count}</strong>
              </span>
            `
          )
          .join('');
      }
    }

    return { msGoal, sessGoal };
  }
}
