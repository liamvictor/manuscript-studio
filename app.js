/**
 * app.js - Main Application Orchestrator
 * Integrates Navigator, WYSIWYG Editor, Split Screen, Drag-and-Drop, Git Sync, and Modals.
 */

import {
  openDB,
  getAllProjects,
  getProject,
  createProject,
  updateProject,
  deleteProject,
  getItemsByProject,
  getItem,
  createItem,
  saveItem,
  moveItem,
  moveToRubbish,
  restoreFromRubbish,
  emptyRubbish,
  deleteItemPermanently,
  duplicateItem,
  seedInitialProjectIfEmpty,
  createExampleProject,
  saveDirectoryHandle,
  getDirectoryHandle,
  getAllDirectoryHandles,
  removeDirectoryHandle,
  saveGitHubConfig,
  getGitHubConfig,
  removeGitHubConfig
} from './db.js';

import {
  EditorInstance,
  calculateWordCount,
  renderDocMarkdown,
  splitMarkdownIntoGuideSections
} from './editor.js';

import {
  isFileSystemAccessSupported,
  slugify,
  sanitiseFolderName,
  pickDirectoryHandle,
  assessDirectoryForProject,
  findLinkedOtherProject,
  pushProjectToDisk,
  pullProjectFromDisk
} from './fs-sync.js';

import {
  parseRepoInput,
  normaliseBasePath,
  testGitHubConnection,
  pushProjectToGitHub,
  pullProjectFromGitHub
} from './github-sync.js';

import {
  parseMarkdownToTree,
  insertParsedTreeIntoProject,
  parseScrivenerFiles,
  importManuscriptFolderAsProject,
  exportProjectToJson,
  importProjectFromJson
} from './importer.js';

import {
  getFlattenedManuscriptItems,
  compileManuscript,
  downloadFile,
  triggerPrintPdf
} from './compiler.js';

import {
  FindReplaceController,
  searchProjectItems,
  replaceAllInText,
  renderHighlightedSnippetHtml
} from './find-replace.js';

import {
  InspectorController,
  getStatusMeta,
  calculateGoalProgress
} from './inspector.js';

// Application Version (displayed in the top navigation bar)
export const APP_VERSION = '1.5.0';

// Application State
const state = {
  currentProject: null,
  allItems: [],
  selectedItemId: null,
  splitActive: false,
  activePaneTarget: 'primary', // 'primary' | 'secondary'
  secondaryItemId: null,
  expandedFolderIds: new Set(),
  expandedGuideKeys: new Set(),
  guides: [],
  guidesLoaded: false,
  guidesHidden: localStorage.getItem('manuscript_guides_hidden') === 'true',
  sidebarCollapsed: localStorage.getItem('manuscript_sidebar_collapsed') === 'true',
  inspectorOpen: localStorage.getItem('manuscript_inspector_open') === 'true',
  focusMode: false,
  searchQuery: '',
  theme: localStorage.getItem('manuscript_theme') || 'light',
  editorMode: localStorage.getItem('manuscript_editor_mode') === 'markdown' ? 'markdown' : 'wysiwyg',
  typography: null
};

// Typography Configuration & Mappings
const FONT_MAP = {
  ui: {
    serif: 'Georgia, "Times New Roman", Garamond, serif',
    system: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif',
    inter: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    humanist: '"Segoe UI", "Calibri", "Candara", sans-serif',
    mono: '"SF Mono", Consolas, "Liberation Mono", Menlo, monospace'
  },
  editor: {
    serif: 'Georgia, "Times New Roman", Garamond, serif',
    sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif',
    mono: '"SF Mono", Consolas, Monaco, "Courier New", monospace',
    dyslexic: '"Atkinson Hyperlegible", "Trebuchet MS", "Segoe UI", sans-serif'
  }
};

const typographyDefaults = {
  uiFont: 'system',
  uiFontSize: 15,
  editorFont: 'mono',
  editorFontSize: 18,
  editorLineHeight: 1.8
};

function getStoredTypography() {
  try {
    const raw = localStorage.getItem('manuscript_typography_v4');
    if (raw) return { ...typographyDefaults, ...JSON.parse(raw) };

    const legacy =
      localStorage.getItem('manuscript_typography_v3') ||
      localStorage.getItem('manuscript_typography_v2') ||
      localStorage.getItem('manuscript_typography');
    if (legacy) {
      const parsed = JSON.parse(legacy);
      const migrated = {
        ...typographyDefaults,
        ...parsed,
        uiFont: parsed.uiFont || 'system',
        uiFontSize: parsed.uiFontSize || 15,
        editorFont: 'mono', // Default editor pane font is fixed-width Typewriter
        editorFontSize: parsed.editorFontSize || 18
      };
      localStorage.setItem('manuscript_typography_v4', JSON.stringify(migrated));
      return migrated;
    }
  } catch (e) {
    console.warn('Failed to parse typography settings', e);
  }
  return { ...typographyDefaults };
}

state.typography = getStoredTypography();

export function applyTypography(settings = {}) {
  state.typography = { ...state.typography, ...settings };
  localStorage.setItem('manuscript_typography_v4', JSON.stringify(state.typography));

  const root = document.documentElement;
  const uiFontVal = FONT_MAP.ui[state.typography.uiFont] || FONT_MAP.ui.system;
  const editorFontVal = FONT_MAP.editor[state.typography.editorFont] || FONT_MAP.editor.mono;

  root.style.setProperty('--font-ui', uiFontVal);
  root.style.setProperty('--font-size-ui', `${state.typography.uiFontSize}px`);
  root.style.setProperty('--font-editor', editorFontVal);
  root.style.setProperty('--font-size-editor', `${state.typography.editorFontSize}px`);
  root.style.setProperty('--line-height-editor', state.typography.editorLineHeight);
}

export function changeEditorFontSize(delta) {
  const current = state.typography.editorFontSize || 18;
  const next = Math.max(12, Math.min(32, current + delta));
  applyTypography({ editorFontSize: next });
}

// Editor Instances
let primaryEditor = null;
let secondaryEditor = null;
let findReplaceCtrl = null;
let inspectorCtrl = null;

function getActiveEditorInstance() {
  return state.activePaneTarget === 'secondary' && state.splitActive
    ? secondaryEditor
    : primaryEditor;
}

function hasUnsavedPendingEdits() {
  return Boolean(
    (primaryEditor && primaryEditor.hasPendingSave()) ||
    (secondaryEditor && secondaryEditor.hasPendingSave())
  );
}

function flushAllPendingSaves() {
  const promises = [];
  if (primaryEditor && primaryEditor.hasPendingSave()) {
    promises.push(primaryEditor.saveNow());
  }
  if (secondaryEditor && secondaryEditor.hasPendingSave()) {
    promises.push(secondaryEditor.saveNow());
  }
  return Promise.all(promises);
}

function setupSaveLifecycleHandlers() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushAllPendingSaves();
    }
  });

  window.addEventListener('pagehide', () => {
    flushAllPendingSaves();
  });

  window.addEventListener('beforeunload', (e) => {
    if (hasUnsavedPendingEdits()) {
      flushAllPendingSaves();
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

// Initialise Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(err => {
      console.warn('Service worker registration failed:', err);
    });
  });
}

// -------------------------------------------------------------
// Bootstrapping
// -------------------------------------------------------------

window.addEventListener('DOMContentLoaded', async () => {
  applyTheme(state.theme);
  applyTypography();
  if (isInspectorOverlayViewport()) {
    state.inspectorOpen = false;
  }
  applySidebarState();
  applyInspectorState();
  setupTopBarEvents();
  setupNavigatorGlobalEvents();
  setupKeyboardShortcuts();
  setupSaveLifecycleHandlers();

  // Initialise Editors, Find & Replace, and Document Inspector
  initEditors();
  initWorkspaceControllers();

  // Load Database and Seed if empty
  await openDB();
  const initialProject = await seedInitialProjectIfEmpty();
  await loadProject(initialProject.id);

  // Load built-in Studio Guides into the Navigator (read-only, app-level)
  loadStudioGuides();
});

function initWorkspaceControllers() {
  const findBarEl = document.getElementById('find-replace-bar');
  if (findBarEl) {
    findReplaceCtrl = new FindReplaceController({
      barEl: findBarEl,
      getActiveEditor: () => getActiveEditorInstance(),
      onOpenProjectFind: (opts) => openProjectFindReplaceModal(opts)
    });
  }

  const inspectorEl = document.getElementById('inspector-sidebar');
  if (inspectorEl) {
    inspectorCtrl = new InspectorController({
      sidebarEl: inspectorEl,
      onUpdateItemMeta: async (item, patch) => {
        if (!item) return;
        const fresh = await getItem(item.id);
        if (!fresh) return;
        if (patch.status !== undefined) fresh.status = patch.status;
        if (patch.synopsis !== undefined) fresh.synopsis = patch.synopsis;
        await saveItem(fresh);
        await refreshNavigatorItems();
        if (inspectorCtrl) {
          inspectorCtrl.setProjectContext(state.currentProject, state.allItems);
          inspectorCtrl.renderGoals();
        }
        triggerAutoGitSync(fresh.project_id);
      },
      onUpdateProjectTargets: async ({ targetWords, sessionTarget }) => {
        if (!state.currentProject) return;
        state.currentProject.settings = {
          ...(state.currentProject.settings || {}),
          target_words: targetWords,
          session_target_words: sessionTarget
        };
        await updateProject(state.currentProject);
        updateGlobalManuscriptStats();
        triggerAutoGitSync(state.currentProject.id);
      }
    });
  }
}

function applyProjectSettings(project) {
  const indentEnabled = Boolean(project?.settings?.paragraph_indent);
  document.documentElement.style.setProperty('--editor-paragraph-indent', indentEnabled ? '1.8em' : '0');
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('manuscript_theme', theme);
  const icon = document.getElementById('theme-icon');
  if (icon) {
    icon.textContent = theme === 'dark' ? '☀️' : '🌙';
  }
}

function initEditors() {
  const canvasPrimary = document.getElementById('canvas-primary');
  const toolbarPrimary = document.getElementById('toolbar-primary');

  primaryEditor = new EditorInstance({
    containerEl: canvasPrimary,
    toolbarEl: toolbarPrimary,
    initialMode: state.editorMode,
    onModeChange: (mode) => {
      state.editorMode = mode;
      localStorage.setItem('manuscript_editor_mode', mode);
    },
    onSave: async (saveData) => {
      await handleEditorSave(saveData, 'primary');
    },
    onStatsChange: (stats) => {
      document.getElementById('primary-pane-stats').textContent = `${stats.words.toLocaleString('en-GB')} words`;
      document.getElementById('stat-active-page').textContent = `${stats.words.toLocaleString('en-GB')} words`;
      updateGlobalManuscriptStats();
    },
    onRequestLink: (linkContext) => {
      openLinkModal(linkContext);
    }
  });

  const canvasSecondary = document.getElementById('canvas-secondary');
  const toolbarSecondary = document.getElementById('toolbar-secondary');

  secondaryEditor = new EditorInstance({
    containerEl: canvasSecondary,
    toolbarEl: toolbarSecondary,
    initialMode: state.editorMode,
    onSave: async (saveData) => {
      await handleEditorSave(saveData, 'secondary');
    },
    onStatsChange: (stats) => {
      document.getElementById('secondary-pane-stats').textContent = `${stats.words.toLocaleString('en-GB')} words`;
      if (state.activePaneTarget === 'secondary') {
        document.getElementById('stat-active-page').textContent = `${stats.words.toLocaleString('en-GB')} words`;
      }
      updateGlobalManuscriptStats();
    },
    onRequestLink: (linkContext) => {
      openLinkModal(linkContext);
    }
  });

  // Track active pane anywhere in either pane (works on read-only Guides, headers, toolbars, empty panes, & editors)
  const panePrimary = document.getElementById('pane-primary');
  const paneSecondary = document.getElementById('pane-secondary');

  const bindPaneActivation = (paneEl, paneName) => {
    if (!paneEl) return;
    paneEl.addEventListener('mousedown', (e) => {
      if (e.target.closest('#btn-close-split')) return;
      setActivePane(paneName);
    });
    paneEl.addEventListener('focusin', (e) => {
      if (e.target.closest('#btn-close-split')) return;
      setActivePane(paneName);
    });
  };

  bindPaneActivation(panePrimary, 'primary');
  bindPaneActivation(paneSecondary, 'secondary');
}

function setActivePane(paneName) {
  const nextPane = paneName === 'secondary' && state.splitActive ? 'secondary' : 'primary';
  if (state.activePaneTarget === nextPane) return;
  state.activePaneTarget = nextPane;
  highlightActivePane();
  syncInspectorToPane(nextPane);
}

function syncInspectorToPane(pane) {
  if (!inspectorCtrl) return;
  const itemId = pane === 'secondary' ? state.secondaryItemId : state.selectedItemId;
  if (!itemId) {
    inspectorCtrl.setActiveItem(null);
    return;
  }
  if (typeof itemId === 'string' && itemId.startsWith('guide:')) {
    const titleEl = document.getElementById(`${pane}-item-title`);
    inspectorCtrl.setActiveItem(null, { guideTitle: titleEl?.textContent || 'Studio Guide' });
    return;
  }
  const item = state.allItems.find(i => i.id === itemId);
  if (item) {
    inspectorCtrl.setActiveItem(item);
  }
}

function highlightActivePane() {
  const p1 = document.getElementById('pane-primary');
  const p2 = document.getElementById('pane-secondary');
  if (!p1 || !p2) return;

  if (!state.splitActive) {
    p1.classList.remove('active-pane');
    p2.classList.remove('active-pane');
    p1.style.borderTop = '';
    p2.style.borderTop = '';
    return;
  }

  const isPrimary = state.activePaneTarget === 'primary';
  p1.classList.toggle('active-pane', isPrimary);
  p2.classList.toggle('active-pane', !isPrimary);
  p1.style.borderTop = isPrimary ? '3px solid var(--accent-color)' : '3px solid transparent';
  p2.style.borderTop = !isPrimary ? '3px solid var(--accent-color)' : '3px solid transparent';
}

/**
 * Choose a sensible default document for the right-hand Split-Screen pane.
 * Prefers a Reference document, then another Manuscript document distinct from the left pane.
 */
export function pickDefaultSecondaryItem(items = [], primaryItemId = null) {
  const refDoc = items.find(
    i => i.root_type === 'reference' && i.type === 'document' && i.id !== primaryItemId
  );
  if (refDoc) return refDoc;

  const otherManuscriptDoc = items.find(
    i => i.root_type === 'manuscript' && i.type === 'document' && i.id !== primaryItemId
  );
  if (otherManuscriptDoc) return otherManuscriptDoc;

  const anyOtherNonRubbishDoc = items.find(
    i => i.root_type !== 'rubbish' && i.type === 'document' && i.id !== primaryItemId
  );
  if (anyOtherNonRubbishDoc) return anyOtherNonRubbishDoc;

  return items.find(i => i.root_type !== 'rubbish' && i.type === 'document') || null;
}

// -------------------------------------------------------------
// Project Management
// -------------------------------------------------------------

async function loadProject(projectId) {
  // Cancel any pending auto-sync timers from the outgoing project
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  if (githubAutoPushTimer) {
    clearTimeout(githubAutoPushTimer);
    githubAutoPushTimer = null;
  }

  // Flush any pending unsaved edits for the outgoing project before switching context
  if (primaryEditor && primaryEditor.hasPendingSave()) {
    await primaryEditor.saveNow();
  }
  if (secondaryEditor && secondaryEditor.hasPendingSave()) {
    await secondaryEditor.saveNow();
  }

  const previousSecondaryGuideId =
    state.splitActive && typeof state.secondaryItemId === 'string' && state.secondaryItemId.startsWith('guide:')
      ? state.secondaryItemId
      : null;

  const project = await getProject(projectId);
  if (!project) return;

  state.currentProject = project;
  state.selectedItemId = null;
  state.secondaryItemId = previousSecondaryGuideId;
  state.expandedFolderIds.clear();
  document.getElementById('active-project-title').textContent = project.title;
  applyProjectSettings(project);

  await refreshNavigatorItems();

  // Expand Manuscript and Reference folders so the project outline is visible
  state.allItems
    .filter(i => i.type === 'folder' && i.root_type !== 'rubbish')
    .forEach(folder => state.expandedFolderIds.add(folder.id));
  renderNavigatorTree();

  // Check Local Folder and GitHub Sync status
  await updateFolderSyncStatus();
  await updateGitHubSyncStatus();

  // Select first available manuscript document in tree order
  const manuscriptItems = state.allItems.filter(i => i.root_type === 'manuscript');
  const orderedDocs = collectDescendantDocuments(null, 'manuscript');
  const firstDoc = orderedDocs[0] || manuscriptItems[0];
  if (firstDoc) {
    await selectItem(firstDoc.id, 'primary');
  } else {
    primaryEditor.loadDocument(null);
  }

  // Keep split-screen secondary pane scoped to the newly loaded project (preserving an open Studio Guide)
  if (state.splitActive && !previousSecondaryGuideId) {
    const secondaryDoc = pickDefaultSecondaryItem(state.allItems, state.selectedItemId);
    if (secondaryDoc) {
      await selectItem(secondaryDoc.id, 'secondary');
      setActivePane('primary');
    } else if (secondaryEditor) {
      secondaryEditor.loadDocument(null);
    }
  } else if (!state.splitActive && secondaryEditor) {
    secondaryEditor.loadDocument(null);
  }

  updateGlobalManuscriptStats();
}

async function refreshNavigatorItems() {
  state.allItems = await getItemsByProject(state.currentProject.id);
  renderNavigatorTree();
  updateRootCounts();
  if (inspectorCtrl) {
    inspectorCtrl.setProjectContext(state.currentProject, state.allItems);
  }
}

function updateRootCounts() {
  const manuscriptCount = state.allItems.filter(i => i.root_type === 'manuscript' && i.type === 'document').length;
  const referenceCount = state.allItems.filter(i => i.root_type === 'reference' && i.type === 'document').length;
  const rubbishCount = state.allItems.filter(i => i.root_type === 'rubbish').length;

  document.getElementById('count-manuscript').textContent = manuscriptCount;
  document.getElementById('count-reference').textContent = referenceCount;
  document.getElementById('count-rubbish').textContent = rubbishCount;
}

function updateGlobalManuscriptStats() {
  const manuscriptDocs = state.allItems.filter(i => i.root_type === 'manuscript' && i.type === 'document');
  let totalWords = manuscriptDocs.reduce((acc, doc) => acc + calculateWordCount(doc.content || ''), 0);

  // Account for unsaved live edits in the active editor so goal progress updates immediately as you type
  if (primaryEditor && !primaryEditor.isReadOnly && primaryEditor.activeItem) {
    if (primaryEditor.isContinuous && primaryEditor.continuousDocs.length > 0) {
      const sections = primaryEditor.containerEl.querySelectorAll('.continuous-section');
      sections.forEach(sec => {
        const docId = sec.getAttribute('data-id');
        const body = sec.querySelector('.continuous-body');
        const storedDoc = manuscriptDocs.find(d => d.id === docId);
        if (storedDoc && body) {
          const storedWords = calculateWordCount(storedDoc.content || '');
          const liveText = body.tagName === 'TEXTAREA' ? body.value : body.innerText;
          const liveWords = calculateWordCount(liveText);
          totalWords = Math.max(0, totalWords - storedWords + liveWords);
        }
      });
    } else if (!primaryEditor.isContinuous && primaryEditor.activeItem.root_type === 'manuscript' && primaryEditor.activeItem.type === 'document') {
      const storedDoc = manuscriptDocs.find(d => d.id === primaryEditor.activeItem.id);
      const storedWords = storedDoc ? calculateWordCount(storedDoc.content || '') : 0;
      const liveWords = calculateWordCount(primaryEditor.getCurrentMarkdown());
      totalWords = Math.max(0, totalWords - storedWords + liveWords);
    }
  }

  document.getElementById('stat-manuscript-total').textContent = `${totalWords.toLocaleString('en-GB')} words`;
  const readingTime = Math.ceil(totalWords / 225);
  document.getElementById('stat-reading-time').textContent = `${readingTime} min`;

  const targetWords = state.currentProject?.settings?.target_words ?? 50000;
  const goal = calculateGoalProgress(totalWords, targetWords);
  const goalBadge = document.getElementById('goal-status-indicator');
  if (goalBadge) {
    if (targetWords > 0) {
      goalBadge.textContent = goal.isComplete
        ? `Goal: ✓ ${goal.rawPercent}%`
        : `Goal: ${goal.percent}%`;
      goalBadge.className = goal.isComplete ? 'status-badge saved' : 'status-badge';
    } else {
      goalBadge.textContent = 'Goal: Off';
      goalBadge.className = 'status-badge';
    }
  }

  if (inspectorCtrl) {
    inspectorCtrl.renderGoals(totalWords);
  }
}

// -------------------------------------------------------------
// Navigator Tree Rendering & Drag-and-Drop
// -------------------------------------------------------------

function renderNavigatorTree() {
  const query = state.searchQuery.toLowerCase().trim();

  renderTreeBranch('manuscript', document.getElementById('tree-manuscript'), query);
  renderTreeBranch('reference', document.getElementById('tree-reference'), query);
  renderTreeBranch('rubbish', document.getElementById('tree-rubbish'), query);
  renderGuidesTree(query);
}

function renderTreeBranch(rootType, containerEl, query = '') {
  containerEl.innerHTML = '';

  const branchItems = state.allItems.filter(i => i.root_type === rootType);

  function buildSubtree(parentId, depth = 0) {
    const children = branchItems
      .filter(i => i.parent_id === parentId)
      .sort((a, b) => a.sort_order - b.sort_order);

    const ul = document.createElement('ul');
    ul.className = 'navigator-node-list';

    for (let childIdx = 0; childIdx < children.length; childIdx++) {
      const item = children[childIdx];
      if (query && !matchesSearch(item, branchItems, query)) {
        continue;
      }

      const li = document.createElement('li');
      li.className = 'navigator-item';
      li.setAttribute('data-id', item.id);
      li.setAttribute('draggable', 'true');

      const isExpanded = state.expandedFolderIds.has(item.id);
      const isSelectedPrimary = state.selectedItemId === item.id;
      const isSelectedSecondary = state.splitActive && state.secondaryItemId === item.id;

      const row = document.createElement('div');
      row.className = `navigator-item-row ${isSelectedPrimary ? 'selected' : ''} ${isSelectedSecondary ? 'selected-secondary' : ''}`.trim();
      row.style.paddingLeft = `${10 + depth * 16}px`;

      // Chevron
      const chevron = document.createElement('span');
      chevron.className = `navigator-chevron ${item.type === 'folder' ? (isExpanded ? 'expanded' : '') : 'hidden'}`;
      chevron.textContent = '▶';
      chevron.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.expandedFolderIds.has(item.id)) {
          state.expandedFolderIds.delete(item.id);
        } else {
          state.expandedFolderIds.add(item.id);
        }
        renderNavigatorTree();
      });

      // Icon
      const icon = document.createElement('span');
      icon.className = 'navigator-item-icon';
      if (item.type === 'folder') {
        icon.textContent = isExpanded ? '📂' : '📁';
      } else {
        icon.textContent = rootType === 'reference' ? '📝' : '📄';
      }

      // Title
      const title = document.createElement('span');
      title.className = 'navigator-item-title';
      title.textContent = item.title;
      title.title = item.title;

      // Inline Action Buttons
      const actions = document.createElement('div');
      actions.className = 'navigator-item-actions';

      if (rootType === 'rubbish') {
        const restoreBtn = document.createElement('button');
        restoreBtn.className = 'navigator-item-action-btn';
        restoreBtn.title = 'Restore item';
        restoreBtn.textContent = '↩';
        restoreBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await restoreFromRubbish(item.id);
          await refreshNavigatorItems();
          triggerAutoGitSync();
        });
        actions.appendChild(restoreBtn);

        const permDelBtn = document.createElement('button');
        permDelBtn.className = 'navigator-item-action-btn';
        permDelBtn.title = 'Delete permanently';
        permDelBtn.textContent = '✕';
        permDelBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (confirm(`Permanently delete "${item.title}"? This cannot be undone.`)) {
            await deleteItemPermanently(item.id);
            await refreshNavigatorItems();
          }
        });
        actions.appendChild(permDelBtn);
      } else {
        const splitOpenBtn = document.createElement('button');
        splitOpenBtn.className = 'navigator-item-action-btn';
        splitOpenBtn.title = 'Open in Split Screen (Right Pane)';
        splitOpenBtn.textContent = '◫';
        splitOpenBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          selectItem(item.id, 'secondary');
        });
        actions.appendChild(splitOpenBtn);

        if (item.type === 'folder') {
          const addDocBtn = document.createElement('button');
          addDocBtn.className = 'navigator-item-action-btn';
          addDocBtn.title = 'Add page inside folder';
          addDocBtn.textContent = '+📄';
          addDocBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            state.expandedFolderIds.add(item.id);
            const newDoc = await createItem({
              projectId: state.currentProject.id,
              parentId: item.id,
              rootType: item.root_type,
              type: 'document',
              title: 'Untitled Page'
            });
            await refreshNavigatorItems();
            selectItem(newDoc.id, state.activePaneTarget);
            triggerAutoGitSync();
          });
          actions.appendChild(addDocBtn);
        }

        if (childIdx > 0) {
          const upBtn = document.createElement('button');
          upBtn.className = 'navigator-item-action-btn';
          upBtn.title = 'Move up';
          upBtn.textContent = '↑';
          upBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            await moveItem({
              itemId: item.id,
              newParentId: item.parent_id,
              newRootType: item.root_type,
              newSortOrder: childIdx - 1
            });
            await refreshNavigatorItems();
            triggerAutoGitSync();
          });
          actions.appendChild(upBtn);
        }

        if (childIdx < children.length - 1) {
          const downBtn = document.createElement('button');
          downBtn.className = 'navigator-item-action-btn';
          downBtn.title = 'Move down';
          downBtn.textContent = '↓';
          downBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            await moveItem({
              itemId: item.id,
              newParentId: item.parent_id,
              newRootType: item.root_type,
              newSortOrder: childIdx + 1
            });
            await refreshNavigatorItems();
            triggerAutoGitSync();
          });
          actions.appendChild(downBtn);
        }

        const renameBtn = document.createElement('button');
        renameBtn.className = 'navigator-item-action-btn';
        renameBtn.title = 'Rename item';
        renameBtn.textContent = '✏️';
        renameBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          startInlineRename(item, title);
        });
        actions.appendChild(renameBtn);

        const dupBtn = document.createElement('button');
        dupBtn.className = 'navigator-item-action-btn';
        dupBtn.title = 'Duplicate item';
        dupBtn.textContent = '📋';
        dupBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const clone = await duplicateItem(item.id);
          await refreshNavigatorItems();
          if (clone) selectItem(clone.id, state.activePaneTarget);
          triggerAutoGitSync();
        });
        actions.appendChild(dupBtn);

        const rubbishBtn = document.createElement('button');
        rubbishBtn.className = 'navigator-item-action-btn';
        rubbishBtn.title = 'Move to Rubbish';
        rubbishBtn.textContent = '🗑️';
        rubbishBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await moveToRubbish(item.id);
          await refreshNavigatorItems();
          triggerAutoGitSync();
        });
        actions.appendChild(rubbishBtn);
      }

      row.appendChild(chevron);
      row.appendChild(icon);
      if (item.type === 'document' && rootType !== 'rubbish' && item.status && item.status !== 'Draft') {
        const statusMeta = getStatusMeta(item.status);
        const dot = document.createElement('span');
        dot.className = `navigator-status-dot status-tone-${statusMeta.tone}`;
        dot.title = `Status: ${statusMeta.label}`;
        row.appendChild(dot);
      }
      row.appendChild(title);
      row.appendChild(actions);

      // Click to select (Alt+Click opens directly in Split Screen right pane)
      row.addEventListener('click', (e) => {
        const target = e.altKey && rootType !== 'rubbish' ? 'secondary' : state.activePaneTarget;
        selectItem(item.id, target);
      });

      // Double-click to rename
      row.addEventListener('dblclick', () => {
        if (rootType !== 'rubbish') {
          startInlineRename(item, title);
        }
      });

      // Setup Drag and Drop
      setupItemDragAndDrop(li, item);

      li.appendChild(row);

      // Recursively append children
      if (item.type === 'folder' && isExpanded) {
        const subList = buildSubtree(item.id, depth + 1);
        if (subList.children.length > 0) {
          li.appendChild(subList);
        }
      }

      ul.appendChild(li);
    }

    return ul;
  }

  const rootList = buildSubtree(null, 0);
  while (rootList.firstChild) {
    containerEl.appendChild(rootList.firstChild);
  }
}

function matchesSearch(item, allItems, query) {
  if (item.title.toLowerCase().includes(query)) return true;
  if (item.content && item.content.toLowerCase().includes(query)) return true;
  // If folder has matching child
  const children = allItems.filter(i => i.parent_id === item.id);
  return children.some(c => matchesSearch(c, allItems, query));
}

function startInlineRename(item, titleElem) {
  const currentTitle = item.title;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'navigator-search-input';
  input.value = currentTitle;
  input.style.padding = '2px 4px';
  input.style.fontSize = '0.85rem';

  const finishRename = async () => {
    const newTitle = input.value.trim() || 'Untitled';
    if (newTitle !== currentTitle) {
      item.title = newTitle;
      await saveItem(item);
      await refreshNavigatorItems();
      triggerAutoGitSync();
    } else {
      titleElem.textContent = currentTitle;
    }
  };

  input.addEventListener('blur', finishRename);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      input.blur();
    } else if (e.key === 'Escape') {
      input.value = currentTitle;
      input.blur();
    }
  });

  titleElem.textContent = '';
  titleElem.appendChild(input);
  input.focus();
  input.select();
}

// -------------------------------------------------------------
// Drag-and-Drop Implementation
// -------------------------------------------------------------

let draggedItemId = null;

function setupItemDragAndDrop(liElem, item) {
  liElem.addEventListener('dragstart', (e) => {
    draggedItemId = item.id;
    liElem.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', item.id);
    e.stopPropagation();
  });

  liElem.addEventListener('dragend', () => {
    draggedItemId = null;
    liElem.classList.remove('dragging');
    clearDragClasses();
  });

  liElem.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!draggedItemId || draggedItemId === item.id) return;

    clearDragClasses();

    const rect = liElem.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;
    const height = rect.height;

    if (item.type === 'folder' && offsetY > height * 0.25 && offsetY < height * 0.75) {
      liElem.classList.add('drag-over-inside');
      e.dataTransfer.dropEffect = 'move';
    } else if (offsetY < height * 0.5) {
      liElem.classList.add('drag-over-top');
      e.dataTransfer.dropEffect = 'move';
    } else {
      liElem.classList.add('drag-over-bottom');
      e.dataTransfer.dropEffect = 'move';
    }
  });

  liElem.addEventListener('dragleave', () => {
    liElem.classList.remove('drag-over-top', 'drag-over-bottom', 'drag-over-inside');
  });

  liElem.addEventListener('drop', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!draggedItemId || draggedItemId === item.id) return;

    const rect = liElem.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;
    const height = rect.height;

    let targetParentId = item.parent_id;
    let targetRootType = item.root_type;
    let targetSortOrder = item.sort_order;

    if (item.type === 'folder' && offsetY > height * 0.25 && offsetY < height * 0.75) {
      // Drop inside folder
      targetParentId = item.id;
      targetRootType = item.root_type;
      targetSortOrder = 999;
      state.expandedFolderIds.add(item.id);
    } else if (offsetY < height * 0.5) {
      // Drop before item
      targetSortOrder = item.sort_order;
    } else {
      // Drop after item
      targetSortOrder = item.sort_order + 1;
    }

    await moveItem({
      itemId: draggedItemId,
      newParentId: targetParentId,
      newRootType: targetRootType,
      newSortOrder: targetSortOrder
    });

    clearDragClasses();
    await refreshNavigatorItems();
    triggerAutoGitSync();
  });
}

function clearDragClasses() {
  document.querySelectorAll('.drag-over-top, .drag-over-bottom, .drag-over-inside').forEach(el => {
    el.classList.remove('drag-over-top', 'drag-over-bottom', 'drag-over-inside');
  });
}

// -------------------------------------------------------------
// Document Selection & Continuous View Mode
// -------------------------------------------------------------

export async function selectItem(itemId, targetPane = 'primary') {
  if (targetPane === 'secondary') {
    ensureSplitScreenVisible();
  }

  const editor = targetPane === 'primary' ? primaryEditor : secondaryEditor;
  if (editor && editor.hasPendingSave()) {
    await editor.saveNow();
  }

  const item = await getItem(itemId);
  if (!item) return;

  if (targetPane === 'primary') {
    state.selectedItemId = itemId;
    state.lastDocumentItemId = itemId;
  } else {
    state.secondaryItemId = itemId;
    state.activePaneTarget = 'secondary';
    highlightActivePane();
  }

  const iconEl = document.getElementById(`${targetPane}-item-icon`);
  const titleEl = document.getElementById(`${targetPane}-item-title`);
  const modeBadgeEl = document.getElementById(`${targetPane}-pane-mode`);

  titleEl.textContent = item.title;

  if (item.type === 'folder') {
    iconEl.textContent = '📁';
    modeBadgeEl.textContent = 'Continuous View';
    // Collect all descendant documents (state.allItems was refreshed by awaited saveNow)
    const descendants = collectDescendantDocuments(item.id, item.root_type);
    editor.loadContinuousView(item, descendants);

    if (targetPane === state.activePaneTarget || targetPane === 'primary') {
      const folderWords = descendants.reduce((acc, d) => acc + calculateWordCount(d.content || ''), 0);
      document.getElementById('stat-active-section').textContent = `${folderWords.toLocaleString('en-GB')} words`;
    }
  } else {
    iconEl.textContent = item.root_type === 'reference' ? '📝' : '📄';
    modeBadgeEl.textContent = 'Document';
    editor.loadDocument(item);

    // Calculate parent folder stats for status bar
    if (targetPane === state.activePaneTarget || targetPane === 'primary') {
      if (item.parent_id) {
        const parentFolder = await getItem(item.parent_id);
        if (parentFolder) {
          const folderDocs = collectDescendantDocuments(parentFolder.id, item.root_type);
          const folderWords = folderDocs.reduce((acc, d) => acc + calculateWordCount(d.content || ''), 0);
          document.getElementById('stat-active-section').textContent = `${folderWords.toLocaleString('en-GB')} words`;
        }
      } else {
        document.getElementById('stat-active-section').textContent = '—';
      }
    }
  }

  if (inspectorCtrl && (targetPane === 'primary' || targetPane === state.activePaneTarget)) {
    inspectorCtrl.setActiveItem(item);
  }

  if (findReplaceCtrl && findReplaceCtrl.isOpen) {
    findReplaceCtrl.refreshMatches({ selectFirst: false });
  }

  if (isMobileViewport()) {
    closeMobileDrawers();
  }

  renderNavigatorTree();
}

function collectDescendantDocuments(folderId, rootType) {
  const branchItems = state.allItems.filter(i => i.root_type === rootType);
  const docs = [];

  function recurse(parentId) {
    const children = branchItems
      .filter(i => i.parent_id === parentId)
      .sort((a, b) => a.sort_order - b.sort_order);

    for (const child of children) {
      if (child.type === 'document') {
        docs.push(child);
      } else if (child.type === 'folder') {
        recurse(child.id);
      }
    }
  }

  recurse(folderId);
  return docs;
}

async function handleEditorSave(saveData, sourcePane = 'primary') {
  let savedProjectId = state.currentProject?.id || null;
  const savedDocIds = new Set();

  if (saveData.isContinuous) {
    for (const update of saveData.updates) {
      const doc = await getItem(update.id);
      if (doc) {
        savedProjectId = doc.project_id;
        doc.content = update.content;
        await saveItem(doc);
        savedDocIds.add(doc.id);
      }
    }
  } else if (saveData.item) {
    savedProjectId = saveData.item.project_id || savedProjectId;
    await saveItem(saveData.item);
    savedDocIds.add(saveData.item.id);
  }

  // Only refresh UI and trigger auto-sync if the saved item belongs to the active project
  if (state.currentProject && savedProjectId === state.currentProject.id) {
    await refreshNavigatorItems();
    updateGlobalManuscriptStats();

    // Keep the opposite Split-Screen pane fresh if it displays the same document (and is not currently focused)
    if (state.splitActive && savedDocIds.size > 0) {
      const otherEditor = sourcePane === 'primary' ? secondaryEditor : primaryEditor;
      if (
        otherEditor &&
        !otherEditor.isReadOnly &&
        otherEditor.activeItem &&
        !otherEditor.containerEl.contains(document.activeElement)
      ) {
        if (!otherEditor.isContinuous && savedDocIds.has(otherEditor.activeItem.id)) {
          const fresh = state.allItems.find(i => i.id === otherEditor.activeItem.id);
          if (fresh) otherEditor.loadDocument(fresh);
        } else if (otherEditor.isContinuous) {
          const touchesContinuous = otherEditor.continuousDocs.some(d => savedDocIds.has(d.id));
          if (touchesContinuous && otherEditor.activeItem.id) {
            const descendants = collectDescendantDocuments(otherEditor.activeItem.id, otherEditor.activeItem.root_type);
            otherEditor.loadContinuousView(otherEditor.activeItem, descendants);
          }
        }
      }
    }

    triggerAutoGitSync(savedProjectId);
  }
}

// -------------------------------------------------------------
// Git Local Folder Sync Triggers
// -------------------------------------------------------------

let syncDebounceTimer = null;
let githubAutoPushTimer = null;

function triggerAutoGitSync(targetProjectId = state.currentProject?.id) {
  if (!targetProjectId) return;

  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(async () => {
    syncDebounceTimer = null;
    if (!state.currentProject || state.currentProject.id !== targetProjectId) return;

    const projectSnapshot = { ...state.currentProject };
    const handle = await getDirectoryHandle(projectSnapshot.id);
    if (handle) {
      const indicator = document.getElementById('sync-status-indicator');
      if (indicator) indicator.textContent = 'Syncing to disk…';
      try {
        const res = await pushProjectToDisk(projectSnapshot);
        if (!state.currentProject || state.currentProject.id !== projectSnapshot.id) return;
        if (res.success) {
          if (indicator) {
            indicator.textContent = `Folder: ${handle.name}`;
            indicator.className = 'status-badge saved';
          }
        } else if (res.conflict === 'different-project') {
          if (indicator) {
            indicator.textContent = 'Folder: Conflict';
            indicator.className = 'status-badge conflict';
          }
          const syncBtnLabel = document.getElementById('sync-btn-label');
          if (syncBtnLabel) syncBtnLabel.textContent = 'Folder Conflict';
        } else if (indicator) {
          indicator.textContent = 'Folder: Paused';
          indicator.className = 'status-badge';
        }
      } catch (e) {
        console.warn('Auto disk sync error:', e);
        if (indicator && state.currentProject?.id === projectSnapshot.id) {
          indicator.textContent = 'Folder: Error';
          indicator.className = 'status-badge';
        }
      }
    }
  }, 1200);

  if (githubAutoPushTimer) clearTimeout(githubAutoPushTimer);
  githubAutoPushTimer = setTimeout(async () => {
    githubAutoPushTimer = null;
    if (!state.currentProject || state.currentProject.id !== targetProjectId) return;

    const projectSnapshot = { ...state.currentProject };
    const ghConfig = await getGitHubConfig(projectSnapshot.id);
    if (ghConfig && ghConfig.autoSync && ghConfig.token && ghConfig.owner && ghConfig.repo) {
      const ghIndicator = document.getElementById('github-status-indicator');
      if (ghIndicator) {
        ghIndicator.textContent = 'GitHub: Syncing…';
        ghIndicator.className = 'status-badge saving';
      }
      try {
        const res = await pushProjectToGitHub(projectSnapshot, ghConfig);
        if (!state.currentProject || state.currentProject.id !== projectSnapshot.id) return;
        if (res.success) {
          if (ghIndicator) {
            ghIndicator.textContent = `GitHub: ${ghConfig.branch || 'main'} ✓`;
            ghIndicator.className = 'status-badge saved';
          }
        } else if (res.conflict) {
          if (ghIndicator) {
            ghIndicator.textContent = 'GitHub: Pull Needed';
            ghIndicator.className = 'status-badge';
          }
        } else if (ghIndicator) {
          ghIndicator.textContent = 'GitHub: Error';
          ghIndicator.className = 'status-badge';
        }
      } catch (e) {
        console.warn('Auto GitHub sync error:', e);
        if (ghIndicator && state.currentProject?.id === projectSnapshot.id) {
          ghIndicator.textContent = 'GitHub: Error';
          ghIndicator.className = 'status-badge';
        }
      }
    }
  }, 4000);
}

async function updateGitHubSyncStatus() {
  const indicator = document.getElementById('github-status-indicator');
  const btnLabel = document.getElementById('github-sync-btn-label');
  const config = await getGitHubConfig(state.currentProject.id);

  if (config && config.owner && config.repo && config.token) {
    const branch = config.branch || 'main';
    if (indicator) {
      indicator.textContent = config.lastSyncedSha
        ? `GitHub: ${branch} ✓`
        : `GitHub: ${branch}`;
      indicator.className = 'status-badge saved';
    }
    if (btnLabel) btnLabel.textContent = 'GitHub Synced';
  } else {
    if (indicator) {
      indicator.textContent = 'GitHub: Off';
      indicator.className = 'status-badge';
    }
    if (btnLabel) btnLabel.textContent = 'GitHub Sync';
  }
}

async function inspectLinkedFolderConflict(dirHandle, project) {
  if (!dirHandle || !project) return null;

  const linkedOther = await findLinkedOtherProject(dirHandle, project.id);
  if (linkedOther) {
    return {
      matchStatus: 'different-project',
      conflictReason: 'linked-to-other-project',
      strictBlock: true,
      otherProjectTitle: linkedOther.title || dirHandle.name,
      linkedOtherProject: linkedOther,
      dirName: dirHandle.name,
      suggestedSubfolderName: slugify(project.title || 'untitled-project')
    };
  }

  try {
    if (typeof dirHandle.queryPermission === 'function' && (await dirHandle.queryPermission({ mode: 'read' })) === 'granted') {
      const assessment = await assessDirectoryForProject(dirHandle, project);
      if (assessment.matchStatus === 'different-project') {
        return assessment;
      }
    }
  } catch {
    // Permission not granted yet; pushProjectToDisk will still guard before writing
  }

  return null;
}

async function updateFolderSyncStatus() {
  const indicator = document.getElementById('sync-status-indicator');
  const syncBtnLabel = document.getElementById('sync-btn-label');
  const syncBtn = document.getElementById('btn-link-folder');
  const project = state.currentProject;
  if (!project) return;

  const handle = await getDirectoryHandle(project.id);
  if (!state.currentProject || state.currentProject.id !== project.id) return;

  if (handle) {
    const conflict = await inspectLinkedFolderConflict(handle, project);
    if (!state.currentProject || state.currentProject.id !== project.id) return;

    if (conflict) {
      indicator.textContent = 'Folder: Conflict';
      indicator.className = 'status-badge conflict';
      indicator.title = `Linked folder "${handle.name}" belongs to "${conflict.otherProjectTitle}". Click to resolve.`;
      syncBtnLabel.textContent = 'Folder Conflict';
      if (syncBtn) syncBtn.title = `Conflict: "${handle.name}" belongs to "${conflict.otherProjectTitle}"`;
    } else {
      indicator.textContent = `Folder: ${handle.name}`;
      indicator.className = 'status-badge saved';
      indicator.title = `Linked to local folder: ${handle.name}`;
      syncBtnLabel.textContent = 'Local Synced';
      if (syncBtn) syncBtn.title = `Linked to local folder: ${handle.name}`;
    }
  } else {
    indicator.textContent = 'Folder: Unlinked';
    indicator.className = 'status-badge';
    indicator.title = 'Click to link a local folder for this project';
    syncBtnLabel.textContent = 'Link Local Folder';
    if (syncBtn) syncBtn.title = 'Link to local directory for clean Git synchronisation';
  }
}

// -------------------------------------------------------------
// UI Event Listeners & Modals
// -------------------------------------------------------------

function setupTopBarEvents() {
  // Sync top-bar version badge
  const versionBadge = document.getElementById('app-version-badge');
  if (versionBadge) {
    versionBadge.textContent = `v${APP_VERSION}`;
  }

  // Brand Logo click
  document.getElementById('brand-logo-btn').addEventListener('click', () => {
    alert(`Manuscript Studio v${APP_VERSION}\nPersonal offline-first writing application.\nActive Project: ${state.currentProject.title}`);
  });

  // Project Switcher
  document.getElementById('project-selector-btn').addEventListener('click', () => {
    openProjectModal();
  });

  // Sidebar Collapse / Mobile Drawer Toggle
  document.getElementById('btn-toggle-sidebar')?.addEventListener('click', toggleSidebar);
  document.getElementById('sidebar-backdrop')?.addEventListener('click', closeMobileDrawers);

  // Find & Replace Bar Toggle
  document.getElementById('btn-find-replace')?.addEventListener('click', () => {
    if (findReplaceCtrl) {
      if (findReplaceCtrl.isOpen) findReplaceCtrl.close();
      else findReplaceCtrl.open({ withReplace: false });
    }
  });

  // Distraction-Free Focus Mode Toggle
  document.getElementById('btn-focus-mode')?.addEventListener('click', () => toggleFocusMode());
  document.getElementById('btn-exit-focus')?.addEventListener('click', () => toggleFocusMode(false));

  // Document Inspector & Word-Count Goals Toggle
  document.getElementById('btn-toggle-inspector')?.addEventListener('click', toggleInspector);
  document.getElementById('btn-close-inspector')?.addEventListener('click', () => {
    state.inspectorOpen = false;
    localStorage.setItem('manuscript_inspector_open', 'false');
    applyInspectorState();
  });
  document.getElementById('goal-status-indicator')?.addEventListener('click', toggleInspector);

  // Sync mobile/desktop drawer classes cleanly on viewport resize
  window.addEventListener('resize', () => {
    if (!isMobileViewport()) {
      document.getElementById('navigator-sidebar')?.classList.remove('mobile-open');
    }
    if (!isInspectorOverlayViewport()) {
      document.getElementById('inspector-sidebar')?.classList.remove('mobile-open');
    }
    updateBackdropVisibility();
  });

  // Split-Screen Toggle
  const splitBtn = document.getElementById('btn-toggle-split');
  splitBtn.addEventListener('click', toggleSplitScreen);
  document.getElementById('btn-close-split').addEventListener('click', toggleSplitScreen);

  // Direct GitHub Sync
  document.getElementById('btn-github-sync').addEventListener('click', () => {
    openGitHubSyncModal();
  });
  document.getElementById('github-status-indicator').addEventListener('click', () => {
    openGitHubSyncModal();
  });

  // Link Local Folder
  document.getElementById('btn-link-folder').addEventListener('click', () => {
    openFolderSyncModal();
  });
  document.getElementById('sync-status-indicator').addEventListener('click', () => {
    openFolderSyncModal();
  });

  // Import Modal
  document.getElementById('btn-import-modal').addEventListener('click', () => {
    openImportModal();
  });

  // Compile Modal
  document.getElementById('btn-compile-modal').addEventListener('click', () => {
    openCompileModal();
  });

  // Typography & Appearance Modal
  const typoBtn = document.getElementById('btn-typography-modal');
  if (typoBtn) {
    typoBtn.addEventListener('click', () => {
      openTypographyModal();
    });
  }

  // Quick Font Size Buttons in Toolbars
  const decPrimary = document.getElementById('btn-quick-font-dec-primary');
  if (decPrimary) decPrimary.addEventListener('click', () => changeEditorFontSize(-1));

  const incPrimary = document.getElementById('btn-quick-font-inc-primary');
  if (incPrimary) incPrimary.addEventListener('click', () => changeEditorFontSize(1));

  const decSecondary = document.getElementById('btn-quick-font-dec-secondary');
  if (decSecondary) decSecondary.addEventListener('click', () => changeEditorFontSize(-1));

  const incSecondary = document.getElementById('btn-quick-font-inc-secondary');
  if (incSecondary) incSecondary.addEventListener('click', () => changeEditorFontSize(1));

  // Theme Toggle
  document.getElementById('btn-theme-toggle').addEventListener('click', () => {
    const newTheme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme(newTheme);
  });

  // Help & Studio Guides Button
  const helpBtn = document.getElementById('btn-help-modal');
  if (helpBtn) {
    helpBtn.addEventListener('click', () => {
      openGuideInWorkspace('user-guide.md', 0);
    });
  }
}

function isMobileViewport() {
  return window.innerWidth <= 768;
}

function isInspectorOverlayViewport() {
  return window.innerWidth <= 1024;
}

function updateBackdropVisibility() {
  const backdrop = document.getElementById('sidebar-backdrop');
  if (!backdrop) return;
  const navOpen = document.getElementById('navigator-sidebar')?.classList.contains('mobile-open');
  const inspOpen = document.getElementById('inspector-sidebar')?.classList.contains('mobile-open');
  backdrop.classList.toggle('visible', Boolean(navOpen || inspOpen));
}

function closeMobileDrawers() {
  document.getElementById('navigator-sidebar')?.classList.remove('mobile-open');
  document.getElementById('inspector-sidebar')?.classList.remove('mobile-open');
  updateBackdropVisibility();
}

function applySidebarState() {
  const nav = document.getElementById('navigator-sidebar');
  const btn = document.getElementById('btn-toggle-sidebar');
  if (!nav) return;
  if (!isMobileViewport()) {
    nav.classList.toggle('collapsed', state.sidebarCollapsed);
    nav.classList.remove('mobile-open');
  }
  if (btn) {
    const isVisible = isMobileViewport() ? nav.classList.contains('mobile-open') : !state.sidebarCollapsed;
    btn.setAttribute('aria-expanded', isVisible ? 'true' : 'false');
  }
  updateBackdropVisibility();
}

function toggleSidebar() {
  const nav = document.getElementById('navigator-sidebar');
  if (!nav) return;
  if (isMobileViewport()) {
    const willOpen = !nav.classList.contains('mobile-open');
    closeMobileDrawers();
    if (willOpen) nav.classList.add('mobile-open');
    updateBackdropVisibility();
  } else {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    localStorage.setItem('manuscript_sidebar_collapsed', state.sidebarCollapsed ? 'true' : 'false');
    applySidebarState();
  }
}

function applyInspectorState() {
  const insp = document.getElementById('inspector-sidebar');
  const btn = document.getElementById('btn-toggle-inspector');
  if (!insp) return;

  if (isInspectorOverlayViewport()) {
    insp.classList.toggle('mobile-open', state.inspectorOpen);
    insp.classList.toggle('collapsed', !state.inspectorOpen);
  } else {
    insp.classList.remove('mobile-open');
    insp.classList.toggle('collapsed', !state.inspectorOpen);
  }
  if (btn) {
    btn.classList.toggle('active', state.inspectorOpen);
    btn.setAttribute('aria-expanded', state.inspectorOpen ? 'true' : 'false');
  }
  updateBackdropVisibility();
}

function toggleInspector() {
  const willOpen = !state.inspectorOpen;
  if (isInspectorOverlayViewport() && willOpen) {
    document.getElementById('navigator-sidebar')?.classList.remove('mobile-open');
  }
  state.inspectorOpen = willOpen;
  localStorage.setItem('manuscript_inspector_open', state.inspectorOpen ? 'true' : 'false');
  applyInspectorState();
}

function toggleFocusMode(forceState = null) {
  state.focusMode = typeof forceState === 'boolean' ? forceState : !state.focusMode;
  document.body.classList.toggle('focus-mode', state.focusMode);
  const btn = document.getElementById('btn-focus-mode');
  if (btn) {
    btn.classList.toggle('active', state.focusMode);
  }
  if (state.focusMode) {
    closeMobileDrawers();
  }
}

function toggleSplitScreen() {
  state.splitActive = !state.splitActive;
  const paneSecondary = document.getElementById('pane-secondary');
  const splitBtn = document.getElementById('btn-toggle-split');

  if (state.splitActive) {
    paneSecondary.style.display = 'flex';
    splitBtn.classList.add('active');

    const isSecondaryGuide = typeof state.secondaryItemId === 'string' && state.secondaryItemId.startsWith('guide:');
    const existingSecondaryDoc = !isSecondaryGuide && state.secondaryItemId
      ? state.allItems.find(i => i.id === state.secondaryItemId && i.root_type !== 'rubbish')
      : null;

    if (isSecondaryGuide && secondaryEditor && secondaryEditor.isReadOnly) {
      // Keep the already loaded Studio Guide in the right pane
    } else if (existingSecondaryDoc) {
      // Reload in case the secondary editor was cleared while split screen was closed
      selectItem(existingSecondaryDoc.id, 'secondary');
    } else {
      const fallbackItem = pickDefaultSecondaryItem(state.allItems, state.selectedItemId);
      if (fallbackItem) {
        selectItem(fallbackItem.id, 'secondary');
      } else if (secondaryEditor) {
        secondaryEditor.loadDocument(null);
      }
    }
  } else {
    paneSecondary.style.display = 'none';
    splitBtn.classList.remove('active');
    state.activePaneTarget = 'primary';
  }

  highlightActivePane();
  renderNavigatorTree();
}

function setupNavigatorGlobalEvents() {
  // Navigator Fonts & Appearance Button
  const navigatorFontsBtn = document.getElementById('btn-navigator-fonts');
  if (navigatorFontsBtn) {
    navigatorFontsBtn.addEventListener('click', () => {
      openTypographyModal();
    });
  }

  // Search filter
  const searchInput = document.getElementById('navigator-search');
  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderNavigatorTree();
  });

  // + Page Button
  document.getElementById('btn-add-page').addEventListener('click', async () => {
    const targetParentId = getTargetParentForNewItem();
    const newDoc = await createItem({
      projectId: state.currentProject.id,
      parentId: targetParentId,
      rootType: 'manuscript',
      type: 'document',
      title: 'New Page'
    });
    if (targetParentId) state.expandedFolderIds.add(targetParentId);
    await refreshNavigatorItems();
    selectItem(newDoc.id, state.activePaneTarget);
    triggerAutoGitSync();
  });

  // + Folder Button
  document.getElementById('btn-add-folder').addEventListener('click', async () => {
    const targetParentId = getTargetParentForNewItem();
    const newFolder = await createItem({
      projectId: state.currentProject.id,
      parentId: targetParentId,
      rootType: 'manuscript',
      type: 'folder',
      title: 'New Chapter'
    });
    if (targetParentId) state.expandedFolderIds.add(targetParentId);
    await refreshNavigatorItems();
    selectItem(newFolder.id, state.activePaneTarget);
    triggerAutoGitSync();
  });

  // Empty Rubbish Button
  document.getElementById('btn-empty-rubbish').addEventListener('click', async (e) => {
    e.stopPropagation();
    if (confirm('Permanently empty all items in Rubbish? This cannot be undone.')) {
      await emptyRubbish(state.currentProject.id);
      await refreshNavigatorItems();
    }
  });

  // Hide Guides Button
  const hideGuidesBtn = document.getElementById('btn-hide-guides');
  if (hideGuidesBtn) {
    hideGuidesBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.guidesHidden = true;
      localStorage.setItem('manuscript_guides_hidden', 'true');
      renderGuidesTree(state.searchQuery.toLowerCase().trim());
    });
  }

  // Guides Root Header Toggle
  const guidesHeader = document.getElementById('root-header-guides');
  const guidesChevron = document.getElementById('chevron-guides');
  const guidesList = document.getElementById('tree-guides');
  if (guidesHeader && guidesChevron && guidesList) {
    guidesHeader.addEventListener('click', (e) => {
      if (e.target.closest('#btn-hide-guides')) return;
      const isVisible = guidesList.style.display !== 'none';
      guidesList.style.display = isVisible ? 'none' : 'block';
      guidesChevron.classList.toggle('expanded', !isVisible);
    });
  }

  // Root Headers toggle expand
  setupRootHeaderToggle('manuscript');
  setupRootHeaderToggle('reference');
  setupRootHeaderToggle('rubbish');
}

function getTargetParentForNewItem() {
  if (!state.selectedItemId) return null;
  const selected = state.allItems.find(i => i.id === state.selectedItemId);
  if (!selected) return null;
  if (selected.type === 'folder') return selected.id;
  return selected.parent_id;
}

function setupRootHeaderToggle(rootType) {
  const header = document.getElementById(`root-header-${rootType}`);
  const chevron = document.getElementById(`chevron-${rootType}`);
  const list = document.getElementById(`tree-${rootType}`);

  header.addEventListener('click', (e) => {
    if (e.target.closest('#btn-empty-rubbish')) return;

    const isVisible = list.style.display !== 'none';
    if (isVisible) {
      list.style.display = 'none';
      chevron.classList.remove('expanded');
    } else {
      list.style.display = 'block';
      chevron.classList.add('expanded');
    }
  });

  // Double click root header opens Continuous View for entire root
  header.addEventListener('dblclick', () => {
    const docs = collectDescendantDocuments(null, rootType);
    primaryEditor.loadContinuousView({ title: `${rootType.toUpperCase()} (All Content)` }, docs);
  });
}

function setupKeyboardShortcuts() {
  window.addEventListener('keydown', (e) => {
    const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
    const modifier = isMac ? e.metaKey : e.ctrlKey;

    if (e.key === 'Escape') {
      const hasModal = Boolean(document.getElementById('active-modal-overlay'));
      if (!hasModal) {
        if (findReplaceCtrl && findReplaceCtrl.isOpen) {
          e.preventDefault();
          findReplaceCtrl.close();
          return;
        }
        if (state.focusMode) {
          e.preventDefault();
          toggleFocusMode(false);
          return;
        }
        closeMobileDrawers();
      }
      return;
    }

    if (modifier && e.key === '\\') {
      e.preventDefault();
      toggleSplitScreen();
    } else if (modifier && e.shiftKey && (e.key === 'm' || e.key === 'M')) {
      e.preventDefault();
      const targetEditor = getActiveEditorInstance();
      if (targetEditor) targetEditor.toggleMode();
    } else if (modifier && e.shiftKey && (e.key === 'h' || e.key === 'H')) {
      e.preventDefault();
      openProjectFindReplaceModal({
        query: findReplaceCtrl?.query || '',
        replacement: findReplaceCtrl?.replacement || '',
        options: findReplaceCtrl ? { ...findReplaceCtrl.options } : {}
      });
    } else if (modifier && e.shiftKey && (e.key === 'b' || e.key === 'B')) {
      e.preventDefault();
      toggleSidebar();
    } else if (modifier && e.shiftKey && (e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      toggleFocusMode();
    } else if (modifier && e.shiftKey && (e.key === 'i' || e.key === 'I')) {
      e.preventDefault();
      toggleInspector();
    } else if (modifier && !e.shiftKey && !e.altKey && (e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      if (findReplaceCtrl) findReplaceCtrl.open({ withReplace: false });
    } else if (modifier && !e.shiftKey && !e.altKey && (e.key === 'h' || e.key === 'H')) {
      e.preventDefault();
      if (findReplaceCtrl) findReplaceCtrl.open({ withReplace: true });
    } else if (modifier && (e.key === 'n' || e.key === 'N') && !e.shiftKey) {
      e.preventDefault();
      document.getElementById('btn-add-page').click();
    } else if (modifier && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      changeEditorFontSize(1);
    } else if (modifier && (e.key === '-' || e.key === '_')) {
      e.preventDefault();
      changeEditorFontSize(-1);
    } else if (e.key === 'F1') {
      e.preventDefault();
      openGuideInWorkspace('user-guide.md', 0);
    }
  });
}

async function openProjectFindReplaceModal({ query = '', replacement = '', options = {} } = {}) {
  // Ensure latest unsaved edits are persisted before searching project-wide
  await flushAllPendingSaves();
  await refreshNavigatorItems();

  const safeVal = (s = '') => String(s)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const bodyHtml = `
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px;">
      <div class="form-group" style="margin-bottom: 0;">
        <label for="proj-find-query">Find across project</label>
        <input type="text" id="proj-find-query" class="form-control" value="${safeVal(query)}" placeholder="Search phrase or pattern…" />
      </div>
      <div class="form-group" style="margin-bottom: 0;">
        <label for="proj-find-replace">Replace with</label>
        <input type="text" id="proj-find-replace" class="form-control" value="${safeVal(replacement)}" placeholder="Replacement text…" />
      </div>
    </div>

    <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin-bottom: 12px; font-size: 0.85rem;">
      <label style="display: inline-flex; align-items: center; gap: 5px; cursor: pointer;">
        <input type="checkbox" id="proj-find-ms" checked /> Manuscript
      </label>
      <label style="display: inline-flex; align-items: center; gap: 5px; cursor: pointer;">
        <input type="checkbox" id="proj-find-ref" checked /> Reference
      </label>
      <span style="color: var(--border-color);">|</span>
      <label style="display: inline-flex; align-items: center; gap: 5px; cursor: pointer;">
        <input type="checkbox" id="proj-find-case" ${options.caseSensitive ? 'checked' : ''} /> Match case
      </label>
      <label style="display: inline-flex; align-items: center; gap: 5px; cursor: pointer;">
        <input type="checkbox" id="proj-find-word" ${options.wholeWord ? 'checked' : ''} /> Whole word
      </label>
      <label style="display: inline-flex; align-items: center; gap: 5px; cursor: pointer;">
        <input type="checkbox" id="proj-find-regex" ${options.useRegex ? 'checked' : ''} /> Regex
      </label>
    </div>

    <div id="proj-find-summary" style="font-size: 0.84rem; color: var(--text-muted); margin-bottom: 8px;">
      Enter a search term to scan your Manuscript and Reference pages.
    </div>
    <div id="proj-find-results" class="project-find-results"></div>
  `;

  let latestSearch = { results: [], totalMatches: 0, matchedDocuments: 0, error: null };

  renderModal('🔍 Find & Replace Across Project', bodyHtml, [
    { label: 'Close', onClick: () => closeModal() },
    {
      label: 'Replace All in Project',
      primary: true,
      onClick: async () => {
        const q = document.getElementById('proj-find-query').value;
        const rep = document.getElementById('proj-find-replace').value;
        const opts = readModalOpts();

        if (!q || latestSearch.totalMatches === 0) {
          alert('No matches to replace.');
          return;
        }

        const ok = confirm(
          `Replace ${latestSearch.totalMatches.toLocaleString('en-GB')} ${latestSearch.totalMatches === 1 ? 'occurrence' : 'occurrences'} across ${latestSearch.matchedDocuments} ${latestSearch.matchedDocuments === 1 ? 'page' : 'pages'}?\n\nRubbish items and built-in Studio Guides are never modified.`
        );
        if (!ok) return;

        let replacedTotal = 0;
        const modifiedIds = new Set();

        for (const group of latestSearch.results) {
          const item = await getItem(group.itemId);
          if (!item) continue;
          const res = replaceAllInText(item.content || '', q, rep, opts);
          if (res.count > 0) {
            item.content = res.text;
            await saveItem(item);
            replacedTotal += res.count;
            modifiedIds.add(item.id);
          }
        }

        await refreshNavigatorItems();
        updateGlobalManuscriptStats();

        // Reload active pane(s) if their document or folder was affected
        if (state.selectedItemId && !String(state.selectedItemId).startsWith('guide:')) {
          const cur = state.allItems.find(i => i.id === state.selectedItemId);
          if (cur && (modifiedIds.has(cur.id) || cur.type === 'folder')) {
            await selectItem(cur.id, 'primary');
          }
        }
        if (state.splitActive && state.secondaryItemId && !String(state.secondaryItemId).startsWith('guide:')) {
          const sec = state.allItems.find(i => i.id === state.secondaryItemId);
          if (sec && (modifiedIds.has(sec.id) || sec.type === 'folder')) {
            await selectItem(sec.id, 'secondary');
          }
        }

        if (replacedTotal > 0) {
          triggerAutoGitSync();
        }
        runModalSearch();
        document.getElementById('proj-find-summary').textContent =
          `Replaced ${replacedTotal.toLocaleString('en-GB')} ${replacedTotal === 1 ? 'occurrence' : 'occurrences'} across ${modifiedIds.size} ${modifiedIds.size === 1 ? 'page' : 'pages'}.`;
      }
    }
  ], { wide: true });

  const qInput = document.getElementById('proj-find-query');
  const resultsEl = document.getElementById('proj-find-results');
  const summaryEl = document.getElementById('proj-find-summary');

  function readModalOpts() {
    return {
      includeManuscript: document.getElementById('proj-find-ms').checked,
      includeReference: document.getElementById('proj-find-ref').checked,
      caseSensitive: document.getElementById('proj-find-case').checked,
      wholeWord: document.getElementById('proj-find-word').checked,
      useRegex: document.getElementById('proj-find-regex').checked
    };
  }

  function runModalSearch() {
    const q = qInput.value;
    const opts = readModalOpts();
    latestSearch = searchProjectItems(state.allItems, q, opts);

    if (!q) {
      summaryEl.textContent = 'Enter a search term to scan your Manuscript and Reference pages.';
      resultsEl.innerHTML = '';
      return;
    }

    if (latestSearch.error) {
      summaryEl.innerHTML = `<span style="color: var(--danger-color);">${escapeSyncHtml(latestSearch.error)}</span>`;
      resultsEl.innerHTML = '';
      return;
    }

    if (latestSearch.totalMatches === 0) {
      summaryEl.textContent = 'No matches found in the selected scope.';
      resultsEl.innerHTML = '<div style="padding: 16px; color: var(--text-muted); font-size: 0.85rem;">Try adjusting your search phrase or scope checkboxes.</div>';
      return;
    }

    summaryEl.textContent = `Found ${latestSearch.totalMatches.toLocaleString('en-GB')} ${latestSearch.totalMatches === 1 ? 'match' : 'matches'} across ${latestSearch.matchedDocuments} ${latestSearch.matchedDocuments === 1 ? 'page' : 'pages'}. Click any hit to jump straight to it.`;

    resultsEl.innerHTML = latestSearch.results.map(group => {
      const hitsHtml = group.matches.slice(0, 50).map((m, hitIdx) => `
        <button type="button" class="project-find-hit-row" data-item-id="${escapeSyncHtml(group.itemId)}" data-hit-idx="${hitIdx}">
          <span class="project-find-line-badge">L${m.lineNumber}</span>
          <span>${renderHighlightedSnippetHtml(m)}</span>
        </button>
      `).join('');
      const truncatedNote = group.matches.length > 50
        ? `<div style="padding: 6px 12px; font-size: 0.76rem; color: var(--text-muted);">…and ${group.matches.length - 50} more matches in this page</div>`
        : '';
      return `
        <div class="project-find-group">
          <div class="project-find-group-header">
            <div>
              <strong>${escapeSyncHtml(group.title)}</strong>
              <span class="project-find-path"> · ${escapeSyncHtml(group.pathLabel)}</span>
            </div>
            <span class="pane-badge">${group.matches.length} ${group.matches.length === 1 ? 'hit' : 'hits'}</span>
          </div>
          ${hitsHtml}
          ${truncatedNote}
        </div>
      `;
    }).join('');

    resultsEl.querySelectorAll('.project-find-hit-row').forEach(btn => {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-item-id');
        const hitIdx = parseInt(btn.getAttribute('data-hit-idx'), 10) || 0;
        const currentOpts = readModalOpts();
        const currentQuery = qInput.value;
        const currentRep = document.getElementById('proj-find-replace').value;

        closeModal();
        await selectItem(targetId, state.activePaneTarget);
        if (findReplaceCtrl) {
          findReplaceCtrl.options = {
            caseSensitive: currentOpts.caseSensitive,
            wholeWord: currentOpts.wholeWord,
            useRegex: currentOpts.useRegex
          };
          findReplaceCtrl.btnCase?.classList.toggle('active', currentOpts.caseSensitive);
          findReplaceCtrl.btnWord?.classList.toggle('active', currentOpts.wholeWord);
          findReplaceCtrl.btnRegex?.classList.toggle('active', currentOpts.useRegex);
          findReplaceCtrl.replacement = currentRep;
          if (findReplaceCtrl.replaceInput) findReplaceCtrl.replaceInput.value = currentRep;
          findReplaceCtrl.open({ withReplace: Boolean(currentRep), initialQuery: currentQuery });
          findReplaceCtrl.refreshMatches({ targetIndex: hitIdx });
        }
      });
    });
  }

  qInput.addEventListener('input', runModalSearch);
  ['proj-find-ms', 'proj-find-ref', 'proj-find-case', 'proj-find-word', 'proj-find-regex'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', runModalSearch);
  });

  runModalSearch();
  qInput.focus();
  qInput.select();
}

// -------------------------------------------------------------
// Modals Implementation
// -------------------------------------------------------------

function renderModal(title, bodyHtml, footerButtons = [], { wide = false } = {}) {
  const container = document.getElementById('modal-container');
  container.innerHTML = `
    <div class="modal-overlay" id="active-modal-overlay">
      <div class="modal-dialog ${wide ? 'modal-wide' : ''}">
        <div class="modal-header">
          <h3>${title}</h3>
          <button class="icon-btn" id="modal-close-x">✕</button>
        </div>
        <div class="modal-body">
          ${bodyHtml}
        </div>
        <div class="modal-footer" id="modal-footer-btns"></div>
      </div>
    </div>
  `;

  const footer = document.getElementById('modal-footer-btns');
  footerButtons.forEach(btnInfo => {
    const btn = document.createElement('button');
    btn.className = `nav-btn ${btnInfo.primary ? 'primary' : ''}`;
    btn.textContent = btnInfo.label;
    btn.addEventListener('click', btnInfo.onClick);
    footer.appendChild(btn);
  });

  const closeBtn = document.getElementById('modal-close-x');
  closeBtn.addEventListener('click', closeModal);

  document.getElementById('active-modal-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'active-modal-overlay') {
      closeModal();
    }
  });
}

function closeModal() {
  document.getElementById('modal-container').innerHTML = '';
}

// 1. Project Management Modal
async function openRenameProjectModal(projectId) {
  const proj = await getProject(projectId);
  if (!proj) return;

  const safeVal = (s = '') => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const indentChecked = Boolean(proj.settings?.paragraph_indent);
  const bodyHtml = `
    <div style="font-size: 0.9rem;">
      <div class="form-group">
        <label for="rename-project-title-input">Project Title</label>
        <input type="text" id="rename-project-title-input" class="form-control" value="${safeVal(proj.title)}" placeholder="Project title" />
      </div>
      <div class="form-group">
        <label for="rename-project-author-input">Author</label>
        <input type="text" id="rename-project-author-input" class="form-control" value="${safeVal(proj.author || '')}" placeholder="Author name" />
      </div>
      <div class="form-group" style="display: flex; align-items: center; gap: 8px; margin-top: 14px;">
        <input type="checkbox" id="rename-project-indent-chk" ${indentChecked ? 'checked' : ''} />
        <label for="rename-project-indent-chk" style="margin: 0; cursor: pointer;">Indent first line of paragraphs (book style)</label>
      </div>
    </div>
  `;

  const saveRename = async () => {
    const titleInput = document.getElementById('rename-project-title-input');
    const authorInput = document.getElementById('rename-project-author-input');
    const indentInput = document.getElementById('rename-project-indent-chk');
    const newTitle = titleInput.value.trim();
    if (!newTitle) {
      titleInput.focus();
      return;
    }
    const newAuthor = authorInput.value.trim() || 'Author';
    const paragraphIndent = Boolean(indentInput?.checked);
    const updated = await updateProject({
      ...proj,
      title: newTitle,
      author: newAuthor,
      settings: {
        ...(proj.settings || {}),
        paragraph_indent: paragraphIndent
      }
    });

    if (state.currentProject && state.currentProject.id === updated.id) {
      state.currentProject = updated;
      document.getElementById('active-project-title').textContent = updated.title;
      applyProjectSettings(updated);
      triggerAutoGitSync();
    }

    openProjectModal();
  };

  renderModal('Project Settings', bodyHtml, [
    {
      label: 'Back',
      primary: false,
      onClick: () => openProjectModal()
    },
    {
      label: 'Save Changes',
      primary: true,
      onClick: saveRename
    }
  ]);

  const titleInput = document.getElementById('rename-project-title-input');
  const authorInput = document.getElementById('rename-project-author-input');
  if (titleInput) {
    titleInput.focus();
    titleInput.select();
    titleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveRename();
      }
    });
  }
  if (authorInput) {
    authorInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveRename();
      }
    });
  }
}

async function openProjectModal() {
  const [projects, dirHandles] = await Promise.all([
    getAllProjects(),
    getAllDirectoryHandles()
  ]);
  const handleByProjectId = new Map(dirHandles.map(entry => [entry.project_id, entry.handle]));
  const safeHtml = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let listHtml = '<div style="margin-bottom: 20px;"><h4>Your Projects</h4><ul style="list-style: none; margin-top: 8px;">';

  projects.forEach(p => {
    const isActive = p.id === state.currentProject.id;
    const linkedHandle = handleByProjectId.get(p.id);
    const folderBadge = linkedHandle
      ? `<span class="status-badge" style="margin-left: 6px; font-size: 0.72rem;" title="Linked local folder: ${safeHtml(linkedHandle.name)}">📁 ${safeHtml(linkedHandle.name)}</span>`
      : '';
    listHtml += `
      <li style="display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; background: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 6px; margin-bottom: 6px;">
        <div>
          <strong>${safeHtml(p.title)}</strong>
          <span style="font-size: 0.75rem; color: var(--text-muted); margin-left: 8px;">${new Date(p.updated_at).toLocaleDateString('en-GB')}</span>
          ${isActive ? '<span class="status-badge saved" style="margin-left: 6px;">Active</span>' : ''}
          ${folderBadge}
        </div>
        <div style="display: flex; gap: 6px;">
          ${!isActive ? `<button class="nav-btn" data-switch-id="${p.id}">Switch</button>` : ''}
          <button class="icon-btn" data-rename-id="${p.id}" title="Project settings / rename">✏️</button>
          <button class="icon-btn" data-export-id="${p.id}" title="Export JSON backup">💾</button>
          ${projects.length > 1 ? `<button class="icon-btn" data-del-id="${p.id}" title="Delete project">🗑️</button>` : ''}
        </div>
      </li>
    `;
  });
  listHtml += '</ul></div>';

  listHtml += `
    <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 20px 0;">
    <h4>Create New Project</h4>
    <div class="form-group" style="margin-top: 10px;">
      <label>Project Title</label>
      <input type="text" id="new-project-title-input" class="form-control" placeholder="e.g., My New Book" />
    </div>
    <div class="form-group">
      <label>Author</label>
      <input type="text" id="new-project-author-input" class="form-control" placeholder="e.g., Your Name" value="${state.currentProject.author || ''}" />
    </div>
    <div class="form-group" style="display: flex; align-items: center; gap: 8px;">
      <input type="checkbox" id="new-project-indent-chk" />
      <label for="new-project-indent-chk" style="margin: 0; cursor: pointer;">Indent first line of paragraphs (book style)</label>
    </div>
  `;

  renderModal('Manage Projects', listHtml, [
    {
      label: 'Create Example Project',
      primary: false,
      onClick: async () => {
        const exampleProj = await createExampleProject();
        closeModal();
        await loadProject(exampleProj.id);
      }
    },
    {
      label: 'Create Project',
      primary: true,
      onClick: async () => {
        const titleInput = document.getElementById('new-project-title-input');
        const authorInput = document.getElementById('new-project-author-input');
        const indentInput = document.getElementById('new-project-indent-chk');
        const title = titleInput.value.trim() || 'Untitled Book';
        const author = authorInput.value.trim() || 'Author';

        const newProj = await createProject({
          title,
          author,
          settings: {
            target_words: 50000,
            theme: state.theme || 'light',
            paragraph_indent: Boolean(indentInput?.checked)
          }
        });
        // Create initial chapter and scene
        const chap = await createItem({
          projectId: newProj.id,
          rootType: 'manuscript',
          type: 'folder',
          title: 'Chapter One'
        });
        await createItem({
          projectId: newProj.id,
          parentId: chap.id,
          rootType: 'manuscript',
          type: 'document',
          title: 'Scene 1',
          content: '# Scene 1\n\nBegin drafting your story here...'
        });
        closeModal();
        await loadProject(newProj.id);
      }
    },
    {
      label: 'Close',
      primary: false,
      onClick: closeModal
    }
  ]);

  // Attach handlers for list buttons
  document.querySelectorAll('[data-switch-id]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const pid = btn.getAttribute('data-switch-id');
      closeModal();
      await loadProject(pid);
    });
  });

  document.querySelectorAll('[data-rename-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-rename-id');
      openRenameProjectModal(pid);
    });
  });

  document.querySelectorAll('[data-export-id]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const pid = btn.getAttribute('data-export-id');
      await exportProjectToJson(pid);
    });
  });

  document.querySelectorAll('[data-del-id]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const pid = btn.getAttribute('data-del-id');
      if (confirm('Delete this project and all its manuscript documents permanently?')) {
        await deleteProject(pid);
        openProjectModal();
      }
    });
  });
}

// 2a. Direct GitHub Sync Modal (PC & Mobile)
async function openGitHubSyncModal() {
  const existing = await getGitHubConfig(state.currentProject.id);
  const safeVal = (s = '') => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const repoValue = existing ? `${existing.owner}/${existing.repo}` : '';
  const branchValue = existing?.branch || 'main';
  const basePathValue = existing?.basePath || '';
  const tokenValue = existing?.token || '';
  const autoSyncChecked = Boolean(existing?.autoSync);
  const lastSyncSummary = existing?.lastSyncedAt
    ? `Last synced ${new Date(existing.lastSyncedAt).toLocaleString('en-GB')} (${(existing.lastSyncedSha || '').slice(0, 7)})`
    : 'Not yet synced with GitHub';

  const bodyHtml = `
    <div style="font-size: 0.9rem; line-height: 1.5;">
      <p style="margin-bottom: 12px; color: var(--text-muted);">
        Sync this project directly with a private or shared GitHub repository as clean Markdown files. Works on <strong>PC, Mac, Linux, iOS, and Android</strong> with no server required.
      </p>

      <div id="gh-status-banner" style="padding: 10px 12px; border-radius: 6px; margin-bottom: 14px; background: var(--bg-primary); border: 1px solid var(--border-color); font-size: 0.85rem;">
        <strong>Status:</strong> <span id="gh-status-text">${safeVal(lastSyncSummary)}</span>
      </div>

      <div class="form-group">
        <label for="gh-repo-input">GitHub Repository (<code>owner/repo</code> or URL)</label>
        <input type="text" id="gh-repo-input" class="form-control" placeholder="e.g., your-username/my-novel" value="${safeVal(repoValue)}" />
      </div>

      <div class="form-group" style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
        <div>
          <label for="gh-branch-input">Branch</label>
          <input type="text" id="gh-branch-input" class="form-control" placeholder="main" value="${safeVal(branchValue)}" />
        </div>
        <div>
          <label for="gh-path-input">Subfolder (optional)</label>
          <input type="text" id="gh-path-input" class="form-control" placeholder="e.g., books/novel-1" value="${safeVal(basePathValue)}" />
        </div>
      </div>

      <div class="form-group">
        <label for="gh-token-input">Fine-Grained Personal Access Token</label>
        <input type="password" id="gh-token-input" class="form-control" placeholder="github_pat_..." value="${safeVal(tokenValue)}" autocomplete="off" />
        <details style="margin-top: 6px; font-size: 0.8rem; color: var(--text-muted);">
          <summary style="cursor: pointer;">How to create a token (30 seconds)</summary>
          <ol style="margin-top: 6px; padding-left: 18px;">
            <li>Open GitHub → <strong>Settings → Developer settings → Personal access tokens → Fine-grained tokens</strong>.</li>
            <li>Select <strong>Only select repositories</strong> and choose your book's repository.</li>
            <li>Under <strong>Repository permissions</strong>, set <strong>Contents</strong> to <strong>Read and write</strong>, then generate and paste the token above.</li>
          </ol>
          <p style="margin-top: 6px;">Your token is stored locally in this browser only and is never included in JSON backups or pushed to GitHub.</p>
        </details>
      </div>

      <div class="form-group">
        <label for="gh-commit-msg-input">Commit Message (optional, used on Push)</label>
        <input type="text" id="gh-commit-msg-input" class="form-control" placeholder="e.g., Draft Chapter 2 revisions" />
      </div>

      <div class="form-group" style="display: flex; align-items: center; gap: 8px;">
        <input type="checkbox" id="gh-autosync-chk" ${autoSyncChecked ? 'checked' : ''} />
        <label for="gh-autosync-chk" style="margin: 0; cursor: pointer;">Auto-push to GitHub 4 seconds after edits (pauses safely on remote conflicts)</label>
      </div>

      <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px;">
        <button type="button" class="nav-btn" id="btn-gh-test">🔍 Test Connection</button>
        <button type="button" class="nav-btn" id="btn-gh-pull">⬇️ Pull from GitHub</button>
        <button type="button" class="nav-btn primary" id="btn-gh-push">⬆️ Push to GitHub</button>
        <button type="button" class="nav-btn" id="btn-gh-docs">📖 Sync & Collaboration Guide</button>
      </div>
    </div>
  `;

  const setBanner = (msg, type = 'info') => {
    const banner = document.getElementById('gh-status-banner');
    const txt = document.getElementById('gh-status-text');
    if (txt) txt.textContent = msg;
    if (banner) {
      if (type === 'ok') {
        banner.style.borderColor = 'var(--success)';
        banner.style.background = 'rgba(46, 139, 87, 0.1)';
      } else if (type === 'error') {
        banner.style.borderColor = 'var(--danger)';
        banner.style.background = 'rgba(217, 79, 79, 0.1)';
      } else {
        banner.style.borderColor = 'var(--border-color)';
        banner.style.background = 'var(--bg-primary)';
      }
    }
  };

  const readFormConfig = () => {
    const repoRaw = document.getElementById('gh-repo-input').value;
    const parsed = parseRepoInput(repoRaw);
    if (!parsed) {
      setBanner('Please enter a valid repository like "username/my-novel".', 'error');
      return null;
    }
    const token = document.getElementById('gh-token-input').value.trim();
    if (!token) {
      setBanner('Please enter your GitHub Personal Access Token.', 'error');
      return null;
    }
    const branch = document.getElementById('gh-branch-input').value.trim() || 'main';
    const basePath = normaliseBasePath(document.getElementById('gh-path-input').value || '');
    const autoSync = document.getElementById('gh-autosync-chk').checked;

    const sameTarget = existing &&
      existing.owner === parsed.owner &&
      existing.repo === parsed.repo &&
      (existing.branch || 'main') === branch &&
      normaliseBasePath(existing.basePath || '') === basePath;

    return {
      owner: parsed.owner,
      repo: parsed.repo,
      branch,
      basePath,
      token,
      autoSync,
      lastSyncedSha: sameTarget ? existing.lastSyncedSha : null,
      lastSyncedAt: sameTarget ? existing.lastSyncedAt : null
    };
  };

  const footerButtons = [
    {
      label: 'Save Settings',
      primary: true,
      onClick: async () => {
        const cfg = readFormConfig();
        if (!cfg) return;
        await saveGitHubConfig(state.currentProject.id, cfg);
        await updateGitHubSyncStatus();
        setBanner(`Saved settings for ${cfg.owner}/${cfg.repo} (${cfg.branch}).`, 'ok');
      }
    }
  ];

  if (existing) {
    footerButtons.push({
      label: 'Disconnect',
      primary: false,
      onClick: async () => {
        if (confirm('Disconnect GitHub Sync for this project? Your local project and remote GitHub repository will both remain intact.')) {
          await removeGitHubConfig(state.currentProject.id);
          await updateGitHubSyncStatus();
          closeModal();
        }
      }
    });
  }

  footerButtons.push({
    label: 'Close',
    primary: false,
    onClick: closeModal
  });

  renderModal('Direct GitHub Sync (PC & Mobile)', bodyHtml, footerButtons);

  document.getElementById('btn-gh-docs').addEventListener('click', () => {
    closeModal();
    openGuideInWorkspace('github-sync-guide.md', 0);
  });

  document.getElementById('btn-gh-test').addEventListener('click', async () => {
    const cfg = readFormConfig();
    if (!cfg) return;
    setBanner('Testing GitHub connection…');
    try {
      const res = await testGitHubConnection(cfg);
      setBanner(res.message, res.ok ? 'ok' : 'error');
    } catch (err) {
      setBanner(`Network error: ${err.message}`, 'error');
    }
  });

  document.getElementById('btn-gh-push').addEventListener('click', async () => {
    const cfg = readFormConfig();
    if (!cfg) return;
    await saveGitHubConfig(state.currentProject.id, cfg);
    const commitMessage = document.getElementById('gh-commit-msg-input').value.trim();

    setBanner('Pushing to GitHub…');
    try {
      let res = await pushProjectToGitHub(state.currentProject, cfg, {
        commitMessage,
        onProgress: (m) => setBanner(m)
      });

      if (res.conflict) {
        const overwrite = confirm(
          `${res.message}\n\nClick Cancel to pull the latest changes first (recommended), or OK to overwrite the remote branch with your local version.`
        );
        if (!overwrite) {
          setBanner('Push paused. Click "Pull from GitHub" to fetch the latest remote version.', 'error');
          return;
        }
        res = await pushProjectToGitHub(state.currentProject, cfg, {
          commitMessage,
          force: true,
          onProgress: (m) => setBanner(m)
        });
      }

      if (res.success) {
        setBanner(res.message, 'ok');
        await updateGitHubSyncStatus();
      } else {
        setBanner(res.message, 'error');
      }
    } catch (err) {
      setBanner(`Push failed: ${err.message}`, 'error');
    }
  });

  document.getElementById('btn-gh-pull').addEventListener('click', async () => {
    const cfg = readFormConfig();
    if (!cfg) return;
    if (!confirm(`Pull latest Manuscript and Reference files from ${cfg.owner}/${cfg.repo} (${cfg.branch})? Local Manuscript and Reference items in this project will be updated to match GitHub (Rubbish is preserved).`)) {
      return;
    }
    await saveGitHubConfig(state.currentProject.id, cfg);
    setBanner('Pulling from GitHub…');
    try {
      const res = await pullProjectFromGitHub(state.currentProject, cfg, {
        onProgress: (m) => setBanner(m)
      });
      if (res.success) {
        await loadProject(state.currentProject.id);
        setBanner(res.message, 'ok');
      } else {
        setBanner(res.message, 'error');
      }
    } catch (err) {
      setBanner(`Pull failed: ${err.message}`, 'error');
    }
  });
}

// 2. Folder Synchronisation Modals
function escapeSyncHtml(s = '') {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatAssessmentSummary(info) {
  const parts = [];
  if (info.manuscriptFiles > 0) parts.push(`${info.manuscriptFiles} Manuscript file${info.manuscriptFiles === 1 ? '' : 's'}`);
  if (info.referenceFiles > 0) parts.push(`${info.referenceFiles} Reference file${info.referenceFiles === 1 ? '' : 's'}`);
  if (info.hasManifest) parts.push('manuscript.json manifest');
  return parts.length > 0 ? parts.join(', ') : `${info.totalFolders || 0} folder(s)`;
}

async function selectAndAssessFolder({ startIn = null } = {}) {
  try {
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    const pickedHandle = await pickDirectoryHandle({ startIn });
    await handlePickedDirectoryHandle(pickedHandle);
  } catch (e) {
    if (e?.name === 'AbortError') return;
    alert(e.message);
  }
}

async function handlePickedDirectoryHandle(pickedHandle) {
  const assessment = await assessDirectoryForProject(pickedHandle, state.currentProject);

  if (assessment.matchStatus === 'different-project') {
    openDifferentProjectFolderModal(pickedHandle, assessment, { alreadyLinked: false });
    return;
  }

  if (assessment.matchStatus === 'same-project' || assessment.matchStatus === 'unknown-manuscript') {
    openExistingFolderChoiceModal(pickedHandle, assessment);
    return;
  }

  if (assessment.matchStatus === 'parent-workspace' || assessment.matchStatus === 'non-empty-other') {
    openCreateSubfolderModal(pickedHandle, assessment);
    return;
  }

  // Empty folder -> safe to link and initialise directly
  await saveDirectoryHandle(state.currentProject.id, pickedHandle);
  const res = await pushProjectToDisk(state.currentProject);
  await updateFolderSyncStatus();
  if (res.success) {
    closeModal();
    alert(`Folder "${pickedHandle.name}" linked and initialised with "${state.currentProject.title}".`);
  } else {
    alert(`Synchronisation error: ${res.reason}`);
  }
}

function openCreateSubfolderModal(parentHandle, assessment) {
  const currentTitle = escapeSyncHtml(state.currentProject.title);
  const parentName = escapeSyncHtml(parentHandle.name);
  const suggested = assessment.suggestedSubfolderName || slugify(state.currentProject.title);
  const isWorkspace = assessment.matchStatus === 'parent-workspace';

  let contextHtml = '';
  if (isWorkspace) {
    const siblingNames = (assessment.siblingProjects || []).map(n => `<code>${escapeSyncHtml(n)}</code>`).join(', ');
    const siblingNote = siblingNames
      ? `<p style="margin: 4px 0 0; font-size: 0.85rem; color: var(--text-muted);">Detected sibling project folder(s): ${siblingNames}</p>`
      : '';
    const existingSubNote = assessment.suggestedSubfolderExists
      ? `<p style="margin: 6px 0 0; font-size: 0.85rem;">An existing subfolder <code>${escapeSyncHtml(assessment.existingSuggestedSubfolderName)}/</code> was already found inside <strong>${parentName}</strong>.</p>`
      : `<p style="margin: 6px 0 0; font-size: 0.85rem;">No local folder for <strong>${currentTitle}</strong> exists inside <strong>${parentName}</strong> yet.</p>`;

    contextHtml = `
      <div style="padding: 10px 12px; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 6px; margin-bottom: 12px;">
        <strong>Project workspace folder detected: "${parentName}"</strong>
        ${siblingNote}
        ${existingSubNote}
      </div>
    `;
  } else {
    const entryCount = assessment.otherTopLevelEntries?.length || 0;
    contextHtml = `
      <div style="padding: 10px 12px; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 6px; margin-bottom: 12px;">
        <strong>"${parentName}" already contains ${entryCount} item${entryCount === 1 ? '' : 's'}</strong>
        <p style="margin: 4px 0 0; font-size: 0.85rem; color: var(--text-muted);">Nothing on disk has been modified yet. Creating a dedicated subfolder keeps <strong>${currentTitle}</strong> cleanly separated from other files.</p>
      </div>
    `;
  }

  const bodyHtml = `
    <div style="font-size: 0.9rem; line-height: 1.6; color: var(--text-main);">
      ${contextHtml}
      <div class="form-group" style="margin-top: 10px;">
        <label for="new-local-subfolder-input">Local folder name inside <code>${parentName}/</code></label>
        <input type="text" id="new-local-subfolder-input" class="form-control" value="${escapeSyncHtml(assessment.existingSuggestedSubfolderName || suggested)}" placeholder="${escapeSyncHtml(suggested)}" />
        <p class="form-help" style="margin-top: 4px;">Creates (or opens) <code>${parentName}/&lt;folder-name&gt;/</code> and links it to <strong>${currentTitle}</strong>.</p>
      </div>
    </div>
  `;

  const openOrCreateSubfolder = async () => {
    const input = document.getElementById('new-local-subfolder-input');
    const folderName = sanitiseFolderName(input?.value || '', state.currentProject.title);

    // Check if the subfolder already exists before creating it so we never overwrite an existing subfolder
    let existingSubDir = null;
    try {
      existingSubDir = await parentHandle.getDirectoryHandle(folderName, { create: false });
    } catch {
      existingSubDir = null;
    }

    if (existingSubDir) {
      await handlePickedDirectoryHandle(existingSubDir);
      return;
    }

    try {
      const createdSubDir = await parentHandle.getDirectoryHandle(folderName, { create: true });
      await saveDirectoryHandle(state.currentProject.id, createdSubDir);
      const res = await pushProjectToDisk(state.currentProject);
      await updateFolderSyncStatus();
      if (res.success) {
        closeModal();
        alert(`Created "${folderName}" inside "${parentHandle.name}" and synced "${state.currentProject.title}".`);
      } else {
        alert(`Synchronisation error: ${res.reason}`);
      }
    } catch (err) {
      alert(`Could not create subfolder "${folderName}": ${err.message}`);
    }
  };

  const buttons = [
    {
      label: assessment.suggestedSubfolderExists
        ? `📁 Open "${assessment.existingSuggestedSubfolderName}/" (Recommended)`
        : '📁 Create Subfolder & Sync (Recommended)',
      primary: true,
      onClick: openOrCreateSubfolder
    }
  ];

  if (!isWorkspace) {
    buttons.push({
      label: `Sync Directly into "${parentHandle.name}"`,
      primary: false,
      onClick: async () => {
        await saveDirectoryHandle(state.currentProject.id, parentHandle);
        const res = await pushProjectToDisk(state.currentProject);
        await updateFolderSyncStatus();
        if (res.success) {
          closeModal();
          alert(`Folder "${parentHandle.name}" linked and initialised with "${state.currentProject.title}".`);
        } else {
          alert(`Synchronisation error: ${res.reason}`);
        }
      }
    });
  }

  buttons.push({
    label: 'Choose Another Folder',
    primary: false,
    onClick: () => selectAndAssessFolder({ startIn: parentHandle })
  });

  buttons.push({
    label: 'Cancel',
    primary: false,
    onClick: closeModal
  });

  renderModal(
    isWorkspace ? 'Create Local Folder for Project' : 'Folder Is Not Empty',
    bodyHtml,
    buttons
  );

  const input = document.getElementById('new-local-subfolder-input');
  if (input) {
    input.focus();
    input.select();
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        openOrCreateSubfolder();
      }
    });
  }
}

function openDifferentProjectFolderModal(dirHandle, assessment, { alreadyLinked = false } = {}) {
  const currentTitle = escapeSyncHtml(state.currentProject.title);
  const folderName = escapeSyncHtml(dirHandle.name);
  const otherTitle = escapeSyncHtml(assessment.otherProjectTitle || 'another project');
  const suggestedSlug = escapeSyncHtml(assessment.suggestedSubfolderName || slugify(state.currentProject.title));

  const reasonLine = assessment.conflictReason === 'linked-to-other-project'
    ? `<strong>"${folderName}"</strong> is already linked to <strong>${otherTitle}</strong>.`
    : `<strong>"${folderName}"</strong> already contains another project: <strong>${otherTitle}</strong> (${escapeSyncHtml(formatAssessmentSummary(assessment))}).`;

  const bodyHtml = `
    <div style="font-size: 0.9rem; line-height: 1.6; color: var(--text-main);">
      <div style="padding: 12px; background: var(--danger-light); color: var(--danger-color); border: 1px solid var(--danger-color); border-radius: 6px; margin-bottom: 12px;">
        <strong>⚠️ Different Project Detected — Overwrite Blocked</strong>
        <p style="margin: 6px 0 0;">${reasonLine}</p>
      </div>
      <p><strong>Nothing on disk has been modified.</strong> <strong>${currentTitle}</strong> needs its own dedicated local folder so <strong>${otherTitle}</strong> is never overwritten.</p>
      <p style="margin-top: 8px; font-size: 0.85rem; color: var(--text-muted);">
        <strong>Tip:</strong> Click <strong>Choose / Create a New Folder</strong> below to create a fresh folder such as <code>${suggestedSlug}</code>—or select the parent folder that holds your projects and Manuscript Studio will offer to create <code>${suggestedSlug}/</code> inside it automatically.
      </p>
    </div>
  `;

  const buttons = [
    {
      label: '📁 Choose / Create a New Folder (Recommended)',
      primary: true,
      onClick: () => selectAndAssessFolder({ startIn: dirHandle })
    }
  ];

  if (alreadyLinked) {
    buttons.push({
      label: 'Unlink Folder',
      primary: false,
      onClick: async () => {
        await removeDirectoryHandle(state.currentProject.id);
        await updateFolderSyncStatus();
        closeModal();
      }
    });
  }

  // Only allow legacy renamed-project override when NOT strictly linked/matched to another known project
  if (!assessment.strictBlock) {
    buttons.push({
      label: 'This Is a Renamed Copy…',
      primary: false,
      onClick: () => {
        if (!confirm(`The folder "${dirHandle.name}" contains a manifest titled "${assessment.otherProjectTitle}", whereas this project is "${state.currentProject.title}".\n\nOnly continue if this folder actually belongs to "${state.currentProject.title}" (for example after renaming it). Continue?`)) {
          return;
        }
        openExistingFolderChoiceModal(dirHandle, assessment, { allowForcePush: true });
      }
    });
  }

  buttons.push({
    label: 'Cancel',
    primary: false,
    onClick: closeModal
  });

  renderModal('Different Project in Selected Folder', bodyHtml, buttons);
}

function openExistingFolderChoiceModal(dirHandle, info, { allowForcePush = false } = {}) {
  const titleLine = info.manifestTitle
    ? `<p style="margin: 6px 0;"><strong>Detected project:</strong> ${escapeSyncHtml(info.manifestTitle)}</p>`
    : '';
  const summaryText = formatAssessmentSummary(info);
  const currentTitle = escapeSyncHtml(state.currentProject.title);
  const folderName = escapeSyncHtml(dirHandle.name);

  const bodyHtml = `
    <div style="font-size: 0.9rem; line-height: 1.6; color: var(--text-main);">
      <div style="padding: 10px 12px; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 6px; margin-bottom: 12px;">
        <strong>Existing files detected in "${folderName}"</strong>
        ${titleLine}
        <p style="margin: 4px 0 0; font-size: 0.85rem; color: var(--text-muted);">Found: ${escapeSyncHtml(summaryText)}</p>
      </div>
      <p><strong>Nothing on disk has been modified and this folder has not been linked yet.</strong> Choose how you would like to proceed for <strong>${currentTitle}</strong>:</p>
      <ul style="margin: 8px 0 0 18px; font-size: 0.85rem; color: var(--text-muted);">
        <li><strong>Pull from Disk (Recommended):</strong> Links this folder and loads its Manuscript and Reference hierarchy into <strong>${currentTitle}</strong> (Rubbish is kept untouched).</li>
        <li><strong>Choose / Create Another Folder:</strong> Leave this folder untouched and pick or create a separate folder for <strong>${currentTitle}</strong>.</li>
        <li><strong>Overwrite Disk:</strong> Links this folder and replaces its Manuscript and Reference files with <strong>${currentTitle}</strong>'s current contents.</li>
      </ul>
    </div>
  `;

  renderModal('Existing Manuscript Folder Detected', bodyHtml, [
    {
      label: '⬇️ Pull from Disk (Recommended)',
      primary: true,
      onClick: async () => {
        if (syncDebounceTimer) {
          clearTimeout(syncDebounceTimer);
          syncDebounceTimer = null;
        }
        await saveDirectoryHandle(state.currentProject.id, dirHandle);
        const res = await pullProjectFromDisk(state.currentProject);
        if (res.success) {
          closeModal();
          await loadProject(state.currentProject.id);
          alert(`Loaded ${res.fileCount} file${res.fileCount === 1 ? '' : 's'} from "${dirHandle.name}".`);
        } else {
          await removeDirectoryHandle(state.currentProject.id);
          await updateFolderSyncStatus();
          alert(`Pull error: ${res.reason}`);
        }
      }
    },
    {
      label: '📁 Choose / Create Another Folder',
      primary: false,
      onClick: () => selectAndAssessFolder({ startIn: dirHandle })
    },
    {
      label: '⬆️ Overwrite Disk',
      primary: false,
      onClick: async () => {
        if (!confirm(`Overwrite existing files inside "${dirHandle.name}" with "${state.currentProject.title}"? Existing Manuscript and Reference files on disk that are not in this project will be removed.`)) {
          return;
        }
        await saveDirectoryHandle(state.currentProject.id, dirHandle);
        const res = await pushProjectToDisk(state.currentProject, { force: allowForcePush });
        if (res.success) {
          closeModal();
          await updateFolderSyncStatus();
          alert('Project pushed to disk.');
        } else {
          await removeDirectoryHandle(state.currentProject.id);
          await updateFolderSyncStatus();
          alert(`Synchronisation error: ${res.reason}`);
        }
      }
    },
    {
      label: 'Cancel',
      primary: false,
      onClick: closeModal
    }
  ]);
}

async function openFolderSyncModal() {
  const isSupported = isFileSystemAccessSupported();
  const dirHandle = await getDirectoryHandle(state.currentProject.id);
  const linkedConflict = dirHandle
    ? await inspectLinkedFolderConflict(dirHandle, state.currentProject)
    : null;
  const projectSlug = slugify(state.currentProject.title);

  let bodyHtml = `
    <div style="font-size: 0.9rem; line-height: 1.6; color: var(--text-main);">
      <p>Local Folder Synchronisation mirrors your active project to a local directory as clean, human-readable Markdown (<code>.md</code>) files inside numbered folders, plus a <code>manuscript.json</code> manifest for exact folder titles.</p>
      <div style="margin: 14px 0; padding: 12px; background: var(--bg-secondary); border-radius: 6px; font-family: var(--font-mono); font-size: 0.8rem;">
        ${escapeSyncHtml(projectSlug)}/<br>
        ├── manuscript.json<br>
        ├── Manuscript/<br>
        │   ├── 01-chapter-one/<br>
        │   │   ├── 01-scene-one.md<br>
        │   │   └── 02-scene-two.md<br>
        └── Reference/<br>
            └── 01-characters.md
      </div>
  `;

  if (!isSupported) {
    bodyHtml += `
      <div style="padding: 10px; background: var(--danger-light); color: var(--danger-color); border-radius: 6px; font-weight: 500;">
        ⚠️ The File System Access API is not supported in this browser. You can still use <strong>Import → Import Manuscript Studio Folder</strong> and <strong>Export</strong> in any browser without limits.
      </div>
    `;
  } else if (dirHandle && linkedConflict) {
    bodyHtml += `
      <div style="padding: 12px; background: var(--danger-light); color: var(--danger-color); border: 1px solid var(--danger-color); border-radius: 6px; font-weight: 500; margin-bottom: 12px;">
        ⚠️ Folder Conflict: <strong>${escapeSyncHtml(dirHandle.name)}</strong> belongs to <strong>${escapeSyncHtml(linkedConflict.otherProjectTitle)}</strong>.
      </div>
      <p>Synchronisation for <strong>${escapeSyncHtml(state.currentProject.title)}</strong> is paused so <strong>${escapeSyncHtml(linkedConflict.otherProjectTitle)}</strong> is not overwritten. Choose or create a separate local folder for this project below.</p>
    `;
  } else if (dirHandle) {
    bodyHtml += `
      <div style="padding: 10px; background: var(--success-light); color: var(--success-color); border-radius: 6px; font-weight: 500; margin-bottom: 12px;">
        ✓ Linked to local folder: <strong>${escapeSyncHtml(dirHandle.name)}</strong>
      </div>
      <p>Changes in your Navigator are automatically written to disk. You can also trigger an immediate push or pull external edits below.</p>
    `;
  } else {
    bodyHtml += `
      <p><strong>${escapeSyncHtml(state.currentProject.title)}</strong> does not have a local folder linked yet. Select an empty folder (such as <code>${escapeSyncHtml(projectSlug)}</code>), or select a parent folder containing your other projects and Manuscript Studio will offer to create a dedicated subfolder for you without touching other projects.</p>
    `;
  }

  bodyHtml += '</div>';

  const buttons = [];

  if (isSupported) {
    if (dirHandle && linkedConflict) {
      buttons.push({
        label: '📁 Choose / Create Separate Folder',
        primary: true,
        onClick: () => selectAndAssessFolder({ startIn: dirHandle })
      });
      buttons.push({
        label: 'Unlink Folder',
        primary: false,
        onClick: async () => {
          await removeDirectoryHandle(state.currentProject.id);
          await updateFolderSyncStatus();
          closeModal();
        }
      });
    } else if (dirHandle) {
      buttons.push({
        label: 'Push Now (Save to Disk)',
        primary: true,
        onClick: async () => {
          const res = await pushProjectToDisk(state.currentProject);
          if (res.success) {
            alert('Project successfully synchronised to disk.');
            closeModal();
            await updateFolderSyncStatus();
          } else if (res.conflict === 'different-project') {
            await updateFolderSyncStatus();
            openDifferentProjectFolderModal(dirHandle, res.assessment, { alreadyLinked: true });
          } else {
            alert(`Synchronisation error: ${res.reason}`);
          }
        }
      });
      buttons.push({
        label: 'Pull from Disk (Reload external Git changes)',
        primary: false,
        onClick: async () => {
          if (confirm('Reload changes from disk? Local Manuscript and Reference items in this project will be updated to match disk (Rubbish is preserved).')) {
            if (syncDebounceTimer) {
              clearTimeout(syncDebounceTimer);
              syncDebounceTimer = null;
            }
            const res = await pullProjectFromDisk(state.currentProject);
            if (res.success) {
              closeModal();
              await loadProject(state.currentProject.id);
              alert(`Successfully reloaded ${res.fileCount} file${res.fileCount === 1 ? '' : 's'} from disk.`);
            } else {
              alert(`Pull error: ${res.reason}`);
            }
          }
        }
      });
      buttons.push({
        label: 'Change Folder…',
        primary: false,
        onClick: () => selectAndAssessFolder({ startIn: dirHandle })
      });
      buttons.push({
        label: 'Unlink Folder',
        primary: false,
        onClick: async () => {
          await removeDirectoryHandle(state.currentProject.id);
          await updateFolderSyncStatus();
          closeModal();
        }
      });
    } else {
      buttons.push({
        label: 'Select & Link Folder',
        primary: true,
        onClick: () => selectAndAssessFolder()
      });
    }
  }

  buttons.push({
    label: 'Close',
    primary: false,
    onClick: closeModal
  });

  renderModal('Git-Friendly Folder Synchronisation', bodyHtml, buttons);
}

// 3. Importer Modal (.md, .txt, Manuscript Folder, .scriv, .json)
function openImportModal() {
  const bodyHtml = `
    <div style="font-size: 0.9rem; line-height: 1.6;">
      <p>Import existing manuscripts or notes into <strong>${state.currentProject.title}</strong>, or import a whole folder as a new project.</p>

      <div style="margin: 16px 0;">
        <label style="font-weight: 600; display: block; margin-bottom: 6px;">1. Import Manuscript Studio Folder (<code>Manuscript/</code> + <code>Reference/</code>)</label>
        <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 8px;">Select a local Manuscript Studio directory (works in all desktop browsers). Reads <code>Manuscript/</code>, <code>Reference/</code>, YAML front matter, and <code>manuscript.json</code> into a new project without modifying files on disk.</p>
        <input type="file" id="import-file-folder" webkitdirectory directory multiple class="form-control" />
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 20px 0;">

      <div style="margin: 16px 0;">
        <label style="font-weight: 600; display: block; margin-bottom: 6px;">2. Import Markdown (.md) or Plain Text (.txt)</label>
        <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 8px;">Single files are automatically split into Chapters and Scenes using headings (<code>#</code>, <code>##</code>) or scene separators.</p>
        <input type="file" id="import-file-md" accept=".md,.txt,.markdown" class="form-control" />
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 20px 0;">

      <div style="margin: 16px 0;">
        <label style="font-weight: 600; display: block; margin-bottom: 6px;">3. Import Scrivener Project (.scriv)</label>
        <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 8px;">Select your <code>.scriv</code> project directory. The binder tree and content files will be parsed into Markdown.</p>
        <input type="file" id="import-file-scriv" webkitdirectory directory multiple class="form-control" />
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 20px 0;">

      <div style="margin: 16px 0;">
        <label style="font-weight: 600; display: block; margin-bottom: 6px;">4. Restore from Backup (.json)</label>
        <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 8px;">Restores a full project archive exported from Manage Projects (not a folder's <code>manuscript.json</code> manifest).</p>
        <input type="file" id="import-file-json" accept=".json" class="form-control" />
      </div>
    </div>
  `;

  renderModal('Import Manuscript', bodyHtml, [
    {
      label: 'Cancel',
      primary: false,
      onClick: closeModal
    }
  ]);

  // 1. Manuscript Studio Folder listener
  const folderInput = document.getElementById('import-file-folder');
  folderInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    const fileMap = new Map();
    for (const file of files) {
      fileMap.set(file.webkitRelativePath || file.name, file);
    }

    try {
      const result = await importManuscriptFolderAsProject(fileMap);
      closeModal();
      await loadProject(result.project.id);
      alert(`Successfully imported "${result.project.title}" (${result.fileCount} file${result.fileCount === 1 ? '' : 's'}).`);
    } catch (err) {
      alert(`Folder import failed: ${err.message}`);
    }
  });

  // 2. Markdown import listener
  const mdInput = document.getElementById('import-file-md');
  mdInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const text = await file.text();
    const tree = parseMarkdownToTree(text, file.name);
    await insertParsedTreeIntoProject(state.currentProject.id, 'manuscript', null, tree);
    await refreshNavigatorItems();
    closeModal();
    alert(`Successfully imported and split "${file.name}" into the Manuscript.`);
    triggerAutoGitSync();
  });

  // 3. Scrivener directory listener
  const scrivInput = document.getElementById('import-file-scriv');
  scrivInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    const fileMap = new Map();
    for (const file of files) {
      // webkitRelativePath gives "MyBook.scriv/Files/Data/..."
      fileMap.set(file.webkitRelativePath || file.name, file);
    }

    try {
      const parsed = await parseScrivenerFiles(fileMap);
      // Insert parsed manuscript items
      if (parsed.manuscriptItems.length > 0) {
        await insertParsedTreeIntoProject(state.currentProject.id, 'manuscript', null, parsed.manuscriptItems);
      }
      if (parsed.researchItems.length > 0) {
        await insertParsedTreeIntoProject(state.currentProject.id, 'reference', null, parsed.researchItems);
      }
      await refreshNavigatorItems();
      closeModal();
      alert(`Successfully imported Scrivener project "${parsed.title}".`);
      triggerAutoGitSync();
    } catch (err) {
      alert(`Scrivener import failed: ${err.message}`);
    }
  });

  // 4. JSON Backup restore listener
  const jsonInput = document.getElementById('import-file-json');
  jsonInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    try {
      const text = await file.text();
      const restored = await importProjectFromJson(text);
      closeModal();
      await loadProject(restored.id);
      alert(`Successfully restored project "${restored.title}".`);
    } catch (err) {
      alert(`Backup restoration failed: ${err.message}`);
    }
  });
}

// 4. Compile & Multi-Format Export Modal
function openCompileModal() {
  const flattened = getFlattenedManuscriptItems(state.allItems);

  let treeCheckboxesHtml = '<div class="compile-tree-list">';
  flattened.forEach((item, idx) => {
    const indent = item.depth * 18;
    treeCheckboxesHtml += `
      <div class="compile-tree-item" style="padding-left: ${8 + indent}px;">
        <input type="checkbox" id="compile-chk-${item.id}" data-id="${item.id}" checked />
        <label for="compile-chk-${item.id}">
          ${item.type === 'folder' ? '📁' : '📄'} ${item.title}
        </label>
      </div>
    `;
  });
  treeCheckboxesHtml += '</div>';

  const bodyHtml = `
    <div>
      <div class="form-group">
        <label>Select Items to Include in Export</label>
        ${treeCheckboxesHtml}
      </div>

      <div class="form-group" style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
        <div>
          <label>Export Format</label>
          <select id="compile-format" class="form-control">
            <option value="pdf">Print / PDF (.pdf)</option>
            <option value="markdown">Markdown (.md)</option>
            <option value="html">Self-Contained HTML (.html)</option>
            <option value="text">Plain Text (.txt)</option>
          </select>
        </div>
        <div>
          <label>Typography Style</label>
          <select id="compile-font" class="form-control">
            <option value="serif">Book Serif (Georgia / Garamond)</option>
            <option value="sans-serif">Clean Sans-Serif (System)</option>
          </select>
        </div>
      </div>

      <div class="form-group" style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
        <div>
          <label>Scene Separator</label>
          <input type="text" id="compile-separator" class="form-control" value="* * *" />
        </div>
        <div style="display: flex; align-items: center; margin-top: 24px;">
          <input type="checkbox" id="compile-title-page" checked style="margin-right: 8px;" />
          <label for="compile-title-page" style="margin: 0; cursor: pointer;">Include Title Page & Word Count</label>
        </div>
      </div>
    </div>
  `;

  renderModal('Export Manuscript', bodyHtml, [
    {
      label: 'Export',
      primary: true,
      onClick: () => {
        const format = document.getElementById('compile-format').value;
        const font = document.getElementById('compile-font').value;
        const separator = document.getElementById('compile-separator').value;
        const includeTitlePage = document.getElementById('compile-title-page').checked;

        // Collect selected items
        const selectedIds = new Set();
        document.querySelectorAll('[id^="compile-chk-"]').forEach(chk => {
          if (chk.checked) selectedIds.add(chk.getAttribute('data-id'));
        });

        const selectedItems = flattened.filter(i => selectedIds.has(i.id));

        if (selectedItems.length === 0) {
          alert('Please select at least one document or folder to export.');
          return;
        }

        const compiledOutput = compileManuscript({
          project: state.currentProject,
          selectedItems,
          format,
          options: {
            includeTitlePage,
            sceneSeparator: separator,
            chapterPageBreak: true,
            fontFamily: font,
            fontSizePt: 12,
            lineSpacing: 1.5,
            marginCm: 2.5
          }
        });

        const slug = state.currentProject.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');

        if (format === 'pdf') {
          triggerPrintPdf(compiledOutput);
        } else if (format === 'markdown') {
          downloadFile(compiledOutput, `${slug}-manuscript.md`, 'text/markdown');
        } else if (format === 'html') {
          downloadFile(compiledOutput, `${slug}-manuscript.html`, 'text/html');
        } else if (format === 'text') {
          downloadFile(compiledOutput, `${slug}-manuscript.txt`, 'text/plain');
        }

        closeModal();
      }
    },
    {
      label: 'Close',
      primary: false,
      onClick: closeModal
    }
  ]);
}

// 5. Insert / Edit Link Modal
function openLinkModal({ editor, label = '', url = '', existingAnchor = null, savedRange = null }) {
  const safeVal = (s = '') => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const isEditing = Boolean(existingAnchor);

  const bodyHtml = `
    <div>
      <div class="form-group">
        <label for="link-url-input">URL</label>
        <input type="url" id="link-url-input" class="form-control" placeholder="https://example.com" value="${safeVal(url)}" />
        <p class="form-help" style="margin-top: 6px;">Supports <code>https://</code>, <code>http://</code>, and <code>mailto:</code> links. You can also type bare <code>https://</code> URLs or Markdown <code>[text](https://...)</code> directly in the editor.</p>
      </div>
      <div class="form-group">
        <label for="link-label-input">Link Text (optional)</label>
        <input type="text" id="link-label-input" class="form-control" placeholder="e.g., Historical Reference" value="${safeVal(label)}" />
      </div>
    </div>
  `;

  const applyLink = () => {
    const urlInput = document.getElementById('link-url-input');
    const labelInput = document.getElementById('link-label-input');
    const rawUrl = urlInput.value.trim();
    if (!rawUrl) {
      urlInput.focus();
      return;
    }
    const ok = editor.insertOrUpdateLink({
      url: rawUrl,
      label: labelInput.value,
      savedRange,
      existingAnchor
    });
    if (!ok) {
      alert('Please enter a valid web address (e.g. https://example.com) or mailto: link.');
      return;
    }
    closeModal();
  };

  const buttons = [
    {
      label: isEditing ? 'Update Link' : 'Insert Link',
      primary: true,
      onClick: applyLink
    }
  ];

  if (isEditing) {
    buttons.push({
      label: 'Remove Link',
      primary: false,
      onClick: () => {
        editor.removeLink(existingAnchor);
        closeModal();
      }
    });
  }

  buttons.push({
    label: 'Cancel',
    primary: false,
    onClick: closeModal
  });

  renderModal(isEditing ? 'Edit Link' : 'Insert Link', bodyHtml, buttons);

  const urlInput = document.getElementById('link-url-input');
  const labelInput = document.getElementById('link-label-input');
  urlInput.focus();
  urlInput.select();

  [urlInput, labelInput].forEach(inp => {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyLink();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeModal();
      }
    });
  });
}

// 6. Typography & Interface Appearance Modal
function openTypographyModal() {
  const t = state.typography || typographyDefaults;

  const uiFonts = [
    { key: 'system', name: 'System Sans (Default)', sample: 'Aa', font: FONT_MAP.ui.system },
    { key: 'inter', name: 'Modern Clean', sample: 'Aa', font: FONT_MAP.ui.inter },
    { key: 'serif', name: 'Book Serif', sample: 'Aa', font: FONT_MAP.ui.serif },
    { key: 'humanist', name: 'Humanist', sample: 'Aa', font: FONT_MAP.ui.humanist },
    { key: 'mono', name: 'Monospace', sample: 'Aa', font: FONT_MAP.ui.mono }
  ];

  const editorFonts = [
    { key: 'mono', name: 'Typewriter (Default)', sample: 'Gg', font: FONT_MAP.editor.mono },
    { key: 'serif', name: 'Book Serif', sample: 'Gg', font: FONT_MAP.editor.serif },
    { key: 'sans', name: 'Modern Sans', sample: 'Gg', font: FONT_MAP.editor.sans },
    { key: 'dyslexic', name: 'High Legibility', sample: 'Gg', font: FONT_MAP.editor.dyslexic }
  ];

  let uiFontChips = '<div class="font-choice-grid">';
  uiFonts.forEach(f => {
    const isActive = t.uiFont === f.key;
    uiFontChips += `
      <div class="font-choice-chip ${isActive ? 'active' : ''}" data-ui-font="${f.key}">
        <span class="font-chip-sample" style="font-family: ${f.font};">${f.sample}</span>
        <span class="font-chip-label">${f.name}</span>
      </div>
    `;
  });
  uiFontChips += '</div>';

  let editorFontChips = '<div class="font-choice-grid">';
  editorFonts.forEach(f => {
    const isActive = t.editorFont === f.key;
    editorFontChips += `
      <div class="font-choice-chip ${isActive ? 'active' : ''}" data-editor-font="${f.key}">
        <span class="font-chip-sample" style="font-family: ${f.font}; font-size: 1.4rem;">${f.sample}</span>
        <span class="font-chip-label">${f.name}</span>
      </div>
    `;
  });
  editorFontChips += '</div>';

  const bodyHtml = `
    <div>
      <!-- Interface Typography -->
      <div class="form-group">
        <label>Interface (UI) Font</label>
        <p class="form-help" style="margin-bottom: 6px;">Controls menus, navigator sidebar, toolbars, and buttons.</p>
        ${uiFontChips}
      </div>

      <div class="form-group">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
          <label style="margin: 0;">Interface Font Size / Scale</label>
          <span class="slider-val-badge" id="val-ui-size">${t.uiFontSize} px</span>
        </div>
        <div class="slider-row">
          <button class="icon-btn" id="btn-ui-dec" style="font-weight: 700;">A−</button>
          <input type="range" id="slider-ui-size" min="11" max="20" step="1" value="${t.uiFontSize}" />
          <button class="icon-btn" id="btn-ui-inc" style="font-weight: 700;">A+</button>
        </div>
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 20px 0;">

      <!-- Manuscript Writing Typography -->
      <div class="form-group">
        <label>Manuscript Writing Font</label>
        <p class="form-help" style="margin-bottom: 6px;">Controls editor and Continuous View canvases.</p>
        ${editorFontChips}
      </div>

      <div class="form-group">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
          <label style="margin: 0;">Manuscript Font Size</label>
          <span class="slider-val-badge" id="val-editor-size">${t.editorFontSize} px</span>
        </div>
        <div class="slider-row">
          <button class="icon-btn" id="btn-ed-dec" style="font-weight: 700;">A−</button>
          <input type="range" id="slider-editor-size" min="13" max="30" step="1" value="${t.editorFontSize}" />
          <button class="icon-btn" id="btn-ed-inc" style="font-weight: 700;">A+</button>
        </div>
      </div>

      <div class="form-group">
        <label>Line Spacing</label>
        <div style="display: flex; gap: 8px; margin-top: 6px;">
          <button class="nav-btn ${t.editorLineHeight == 1.5 ? 'primary' : ''}" data-line-height="1.5">Compact (1.5)</button>
          <button class="nav-btn ${t.editorLineHeight == 1.8 ? 'primary' : ''}" data-line-height="1.8">Standard (1.8)</button>
          <button class="nav-btn ${t.editorLineHeight == 2.1 ? 'primary' : ''}" data-line-height="2.1">Relaxed (2.1)</button>
        </div>
      </div>

      <div class="form-group" style="display: flex; align-items: center; gap: 8px; margin-top: 14px;">
        <input type="checkbox" id="chk-project-paragraph-indent" ${state.currentProject?.settings?.paragraph_indent ? 'checked' : ''} />
        <label for="chk-project-paragraph-indent" style="margin: 0; cursor: pointer;">Indent first line of paragraphs (this project only)</label>
      </div>

      <!-- Live Interactive Preview -->
      <div class="typography-preview-card">
        <div class="typography-preview-title">Live Preview</div>
        <div class="typography-preview-sample" id="modal-live-preview">
          Lorem ipsum dolor sit amet, consectetur adipiscing elit. Adjust your manuscript font, text size, and line spacing here to preview comfortable long-form reading.
        </div>
      </div>
    </div>
  `;

  renderModal('Typography & Interface Appearance', bodyHtml, [
    {
      label: 'Reset to Defaults',
      primary: false,
      onClick: () => {
        applyTypography(typographyDefaults);
        openTypographyModal(); // re-render modal with defaults
      }
    },
    {
      label: 'Done',
      primary: true,
      onClick: closeModal
    }
  ]);

  const updatePreview = () => {
    const preview = document.getElementById('modal-live-preview');
    if (preview) {
      preview.style.fontFamily = FONT_MAP.editor[state.typography.editorFont] || FONT_MAP.editor.mono;
      preview.style.fontSize = `${state.typography.editorFontSize}px`;
      preview.style.lineHeight = state.typography.editorLineHeight;
      preview.style.textIndent = state.currentProject?.settings?.paragraph_indent ? '1.8em' : '0';
    }
  };

  // UI Font Selection
  document.querySelectorAll('[data-ui-font]').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('[data-ui-font]').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      const fontKey = chip.getAttribute('data-ui-font');
      applyTypography({ uiFont: fontKey });
    });
  });

  // UI Font Size Slider & Steppers
  const uiSlider = document.getElementById('slider-ui-size');
  const uiBadge = document.getElementById('val-ui-size');
  uiSlider.addEventListener('input', (e) => {
    const val = parseInt(e.target.value, 10);
    uiBadge.textContent = `${val} px`;
    applyTypography({ uiFontSize: val });
  });

  document.getElementById('btn-ui-dec').addEventListener('click', () => {
    const cur = state.typography.uiFontSize;
    if (cur > 11) {
      const next = cur - 1;
      uiSlider.value = next;
      uiBadge.textContent = `${next} px`;
      applyTypography({ uiFontSize: next });
    }
  });

  document.getElementById('btn-ui-inc').addEventListener('click', () => {
    const cur = state.typography.uiFontSize;
    if (cur < 20) {
      const next = cur + 1;
      uiSlider.value = next;
      uiBadge.textContent = `${next} px`;
      applyTypography({ uiFontSize: next });
    }
  });

  // Editor Font Selection
  document.querySelectorAll('[data-editor-font]').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('[data-editor-font]').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      const fontKey = chip.getAttribute('data-editor-font');
      applyTypography({ editorFont: fontKey });
      updatePreview();
    });
  });

  // Editor Font Size Slider & Steppers
  const edSlider = document.getElementById('slider-editor-size');
  const edBadge = document.getElementById('val-editor-size');
  edSlider.addEventListener('input', (e) => {
    const val = parseInt(e.target.value, 10);
    edBadge.textContent = `${val} px`;
    applyTypography({ editorFontSize: val });
    updatePreview();
  });

  document.getElementById('btn-ed-dec').addEventListener('click', () => {
    const cur = state.typography.editorFontSize;
    if (cur > 13) {
      const next = cur - 1;
      edSlider.value = next;
      edBadge.textContent = `${next} px`;
      applyTypography({ editorFontSize: next });
      updatePreview();
    }
  });

  document.getElementById('btn-ed-inc').addEventListener('click', () => {
    const cur = state.typography.editorFontSize;
    if (cur < 30) {
      const next = cur + 1;
      edSlider.value = next;
      edBadge.textContent = `${next} px`;
      applyTypography({ editorFontSize: next });
      updatePreview();
    }
  });

  // Line Height Buttons
  document.querySelectorAll('[data-line-height]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-line-height]').forEach(b => b.classList.remove('primary'));
      btn.classList.add('primary');
      const lh = parseFloat(btn.getAttribute('data-line-height'));
      applyTypography({ editorLineHeight: lh });
      updatePreview();
    });
  });

  // Per-Project Paragraph Indent Toggle
  const indentChk = document.getElementById('chk-project-paragraph-indent');
  if (indentChk && state.currentProject) {
    indentChk.addEventListener('change', async () => {
      const updated = await updateProject({
        ...state.currentProject,
        settings: {
          ...(state.currentProject.settings || {}),
          paragraph_indent: Boolean(indentChk.checked)
        }
      });
      state.currentProject = updated;
      applyProjectSettings(updated);
      updatePreview();
      triggerAutoGitSync();
    });
  }

  updatePreview();
}

// 6. Built-In Sectioned Studio Guides (Navigator Root — Read-Only, Never Synced)
const STUDIO_GUIDES = [
  { key: 'user-guide.md', icon: '📘', label: 'Complete User Guide', file: 'user-guide.md' },
  { key: 'github-sync-guide.md', icon: '☁️', label: 'GitHub Sync Guide', file: 'github-sync-guide.md' },
  { key: 'sync-architecture.md', icon: '🏗️', label: 'Sync Architecture', file: 'sync-architecture.md' }
];
let studioGuidesLoadPromise = null;

function ensureSplitScreenVisible() {
  if (state.splitActive) return;
  state.splitActive = true;
  const paneSecondary = document.getElementById('pane-secondary');
  const splitBtn = document.getElementById('btn-toggle-split');
  if (paneSecondary) paneSecondary.style.display = 'flex';
  if (splitBtn) splitBtn.classList.add('active');
  highlightActivePane();
}

async function loadStudioGuides() {
  if (state.guidesLoaded) return state.guides;
  if (studioGuidesLoadPromise) return studioGuidesLoadPromise;

  studioGuidesLoadPromise = (async () => {
    const loaded = await Promise.all(
      STUDIO_GUIDES.map(async (meta) => {
        try {
          const res = await fetch(`./${meta.file}`);
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          const md = await res.text();
          const parsed = splitMarkdownIntoGuideSections(md, {
            docKey: meta.key,
            fallbackTitle: meta.label
          });
          return {
            ...parsed,
            icon: meta.icon,
            label: meta.label,
            file: meta.file,
            loadError: null
          };
        } catch (err) {
          return {
            id: `guide:${meta.key}`,
            docKey: meta.key,
            title: meta.label,
            label: meta.label,
            icon: meta.icon,
            file: meta.file,
            intro: '',
            fullMarkdown: '',
            sections: [],
            searchText: meta.label.toLowerCase(),
            loadError: err?.message || 'Unable to load guide file'
          };
        }
      })
    );

    state.guides = loaded;
    state.guidesLoaded = true;

    const countEl = document.getElementById('count-guides');
    if (countEl) countEl.textContent = String(loaded.length);

    renderGuidesTree(state.searchQuery.toLowerCase().trim());
    return loaded;
  })();

  return studioGuidesLoadPromise;
}

function renderGuidesTree(query = '') {
  const sectionEl = document.getElementById('root-section-guides');
  const containerEl = document.getElementById('tree-guides');
  if (!sectionEl || !containerEl) return;

  sectionEl.style.display = state.guidesHidden ? 'none' : '';
  if (state.guidesHidden) return;

  containerEl.innerHTML = '';

  const isGuideIdSelected = (id) =>
    state.selectedItemId === id || (state.splitActive && state.secondaryItemId === id);

  for (const guide of state.guides) {
    const matchingSections = query
      ? guide.sections.filter(s => s.searchText.includes(query))
      : guide.sections;

    const guideTitleMatches = !query || guide.label.toLowerCase().includes(query) || guide.title.toLowerCase().includes(query);
    if (query && !guideTitleMatches && matchingSections.length === 0) {
      continue;
    }

    const sectionsToShow = query && !guideTitleMatches ? matchingSections : guide.sections;
    const isExpanded = Boolean(query) || state.expandedGuideKeys.has(guide.docKey);
    const hasSections = sectionsToShow.length > 0;

    const li = document.createElement('li');
    li.className = 'navigator-item navigator-guide-item';
    li.setAttribute('data-id', guide.id);
    li.setAttribute('draggable', 'false');

    const row = document.createElement('div');
    row.className = `navigator-item-row ${isGuideIdSelected(guide.id) ? 'selected' : ''}`;
    row.style.paddingLeft = '10px';

    const chevron = document.createElement('span');
    chevron.className = `navigator-chevron ${hasSections ? (isExpanded ? 'expanded' : '') : 'hidden'}`;
    chevron.textContent = '▶';
    chevron.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.expandedGuideKeys.has(guide.docKey)) {
        state.expandedGuideKeys.delete(guide.docKey);
      } else {
        state.expandedGuideKeys.add(guide.docKey);
      }
      renderGuidesTree(query);
    });

    const icon = document.createElement('span');
    icon.className = 'navigator-item-icon';
    icon.textContent = guide.icon;

    const title = document.createElement('span');
    title.className = 'navigator-item-title';
    title.textContent = guide.label;
    title.title = `${guide.title} (${guide.sections.length} sections)`;

    const actions = document.createElement('div');
    actions.className = 'navigator-item-actions';

    const splitBtn = document.createElement('button');
    splitBtn.className = 'navigator-item-action-btn';
    splitBtn.title = 'Open full guide in Split Screen';
    splitBtn.textContent = '◫';
    splitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.expandedGuideKeys.add(guide.docKey);
      selectGuide(guide.docKey, null, 'secondary');
    });
    actions.appendChild(splitBtn);

    row.appendChild(chevron);
    row.appendChild(icon);
    row.appendChild(title);
    row.appendChild(actions);

    row.addEventListener('click', () => {
      state.expandedGuideKeys.add(guide.docKey);
      selectGuide(guide.docKey, null, state.activePaneTarget);
    });

    li.appendChild(row);

    if (hasSections && isExpanded) {
      const subList = document.createElement('ul');
      subList.className = 'navigator-node-list';

      for (const sec of sectionsToShow) {
        const secLi = document.createElement('li');
        secLi.className = 'navigator-item navigator-guide-section';
        secLi.setAttribute('data-id', sec.id);
        secLi.setAttribute('draggable', 'false');

        const secRow = document.createElement('div');
        secRow.className = `navigator-item-row ${isGuideIdSelected(sec.id) ? 'selected' : ''}`;
        secRow.style.paddingLeft = '26px';

        const spacer = document.createElement('span');
        spacer.className = 'navigator-chevron hidden';
        spacer.textContent = '▶';

        const secIcon = document.createElement('span');
        secIcon.className = 'navigator-item-icon';
        secIcon.textContent = '📖';

        const secTitle = document.createElement('span');
        secTitle.className = 'navigator-item-title';
        secTitle.textContent = sec.title;
        secTitle.title = `${guide.label} — ${sec.title}`;

        const secActions = document.createElement('div');
        secActions.className = 'navigator-item-actions';

        const secSplitBtn = document.createElement('button');
        secSplitBtn.className = 'navigator-item-action-btn';
        secSplitBtn.title = 'Open section in Split Screen';
        secSplitBtn.textContent = '◫';
        secSplitBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          selectGuide(guide.docKey, sec.index, 'secondary');
        });
        secActions.appendChild(secSplitBtn);

        secRow.appendChild(spacer);
        secRow.appendChild(secIcon);
        secRow.appendChild(secTitle);
        secRow.appendChild(secActions);

        secRow.addEventListener('click', () => {
          selectGuide(guide.docKey, sec.index, state.activePaneTarget);
        });

        secLi.appendChild(secRow);
        subList.appendChild(secLi);
      }

      li.appendChild(subList);
    }

    containerEl.appendChild(li);
  }
}

async function selectGuide(docKey, sectionIndex = null, targetPane = 'primary') {
  if (!state.guidesLoaded) {
    await loadStudioGuides();
  }

  const guide = state.guides.find(g => g.docKey === docKey) || state.guides[0];
  if (!guide) return;

  if (targetPane === 'secondary') {
    ensureSplitScreenVisible();
  }

  const editor = targetPane === 'primary' ? primaryEditor : secondaryEditor;
  if (editor && editor.hasPendingSave()) {
    await editor.saveNow();
  }

  const validIndex =
    typeof sectionIndex === 'number' &&
    sectionIndex >= 0 &&
    sectionIndex < guide.sections.length
      ? sectionIndex
      : null;

  const section = validIndex !== null ? guide.sections[validIndex] : null;
  const activeId = section ? section.id : guide.id;

  if (targetPane === 'primary') {
    state.selectedItemId = activeId;
  } else {
    state.secondaryItemId = activeId;
  }

  const iconEl = document.getElementById(`${targetPane}-item-icon`);
  const titleEl = document.getElementById(`${targetPane}-item-title`);
  const modeBadgeEl = document.getElementById(`${targetPane}-pane-mode`);
  const statsEl = document.getElementById(`${targetPane}-pane-stats`);

  if (iconEl) iconEl.textContent = guide.icon;
  if (titleEl) titleEl.textContent = section ? section.title : guide.label;
  if (modeBadgeEl) modeBadgeEl.textContent = 'Guide · Read-Only';
  if (statsEl) {
    statsEl.textContent = section
      ? `${guide.label} · ${validIndex + 1} / ${guide.sections.length}`
      : `${guide.sections.length} ${guide.sections.length === 1 ? 'section' : 'sections'}`;
  }

  if (targetPane === 'primary') {
    const activePageEl = document.getElementById('stat-active-page');
    const activeSecEl = document.getElementById('stat-active-section');
    if (activePageEl) activePageEl.textContent = 'Guide';
    if (activeSecEl) activeSecEl.textContent = 'Read-only';
  }

  let bodyHtml = '';
  if (guide.loadError) {
    bodyHtml = `
      <div class="doc-viewer">
        <h1>${escapeSyncHtml(guide.label)}</h1>
        <div style="padding: 12px 14px; border-radius: 6px; border: 1px solid var(--border-color); background: var(--bg-secondary);">
          <p><strong>Could not load <code>${escapeSyncHtml(guide.file)}</code> automatically.</strong></p>
          <p style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 0;">Serve Manuscript Studio over a local HTTP server (e.g. <code>python3 -m http.server 8080</code>) or GitHub Pages so built-in Markdown guides can be loaded and cached offline.</p>
        </div>
      </div>
    `;
  } else {
    const showSideBySideBtn = targetPane === 'primary' && !state.splitActive && window.innerWidth > 900;
    const bannerActions = [];
    if (section) {
      bannerActions.push('<button type="button" class="nav-btn" data-guide-action="full" style="padding: 4px 8px; font-size: 0.78rem;">View Full Guide</button>');
    }
    if (showSideBySideBtn) {
      bannerActions.push('<button type="button" class="nav-btn" data-guide-action="split" style="padding: 4px 8px; font-size: 0.78rem;">◫ Open Side-by-Side</button>');
    }

    const introCallout = section && validIndex === 0 && guide.intro
      ? `<div class="doc-viewer" style="margin-bottom: 16px;">${renderDocMarkdown(guide.intro)}</div>`
      : '';

    const renderedBody = section
      ? renderDocMarkdown(section.markdown)
      : renderDocMarkdown(guide.fullMarkdown);

    let navHtml = '';
    if (section && guide.sections.length > 1) {
      const prevSec = validIndex > 0 ? guide.sections[validIndex - 1] : null;
      const nextSec = validIndex < guide.sections.length - 1 ? guide.sections[validIndex + 1] : null;
      navHtml = `
        <div class="guide-section-nav">
          ${prevSec
            ? `<button type="button" class="guide-section-nav-btn" data-guide-nav="${prevSec.index}">← <span>${escapeSyncHtml(prevSec.title)}</span></button>`
            : '<span></span>'}
          ${nextSec
            ? `<button type="button" class="guide-section-nav-btn" data-guide-nav="${nextSec.index}"><span>${escapeSyncHtml(nextSec.title)}</span> →</button>`
            : '<span></span>'}
        </div>
      `;
    }

    bodyHtml = `
      <div class="guide-pane-banner">
        <div class="guide-pane-banner-meta">
          <span class="guide-readonly-pill">${escapeSyncHtml(guide.label)}</span>
          <span>Read-only · Never exported or synced to your book</span>
        </div>
        ${bannerActions.length ? `<div class="guide-pane-actions">${bannerActions.join('')}</div>` : ''}
      </div>
      ${introCallout}
      <div class="doc-viewer">${renderedBody}</div>
      ${navHtml}
    `;
  }

  editor.loadReadOnlyView(bodyHtml);

  // Bind guide actions & cross-doc links inside the rendered canvas
  const canvasEl = editor.containerEl;
  canvasEl.querySelectorAll('a[data-doc-file]').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const targetDoc = link.getAttribute('data-doc-file');
      if (targetDoc) {
        state.expandedGuideKeys.add(targetDoc);
        selectGuide(targetDoc, null, targetPane);
      }
    });
  });

  canvasEl.querySelectorAll('[data-guide-nav]').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextIdx = parseInt(btn.getAttribute('data-guide-nav'), 10);
      if (!Number.isNaN(nextIdx)) {
        selectGuide(guide.docKey, nextIdx, targetPane);
      }
    });
  });

  const fullBtn = canvasEl.querySelector('[data-guide-action="full"]');
  if (fullBtn) {
    fullBtn.addEventListener('click', () => {
      selectGuide(guide.docKey, null, targetPane);
    });
  }

  const splitSideBtn = canvasEl.querySelector('[data-guide-action="split"]');
  if (splitSideBtn) {
    splitSideBtn.addEventListener('click', async () => {
      await selectGuide(guide.docKey, validIndex, 'secondary');
      // Restore the user's manuscript document in the left pane
      const fallbackDoc =
        (state.lastDocumentItemId && state.allItems.find(i => i.id === state.lastDocumentItemId)) ||
        collectDescendantDocuments(null, 'manuscript')[0] ||
        state.allItems.find(i => i.type === 'document');
      if (fallbackDoc) {
        await selectItem(fallbackDoc.id, 'primary');
      }
    });
  }

  if (inspectorCtrl && (targetPane === 'primary' || targetPane === state.activePaneTarget)) {
    inspectorCtrl.setActiveItem(null, { guideTitle: section ? section.title : guide.label });
  }

  if (isMobileViewport()) {
    closeMobileDrawers();
  }

  renderNavigatorTree();
}

async function openGuideInWorkspace(docKey = 'user-guide.md', sectionIndex = 0) {
  // Always ensure the Guides root is visible and expanded
  state.guidesHidden = false;
  localStorage.setItem('manuscript_guides_hidden', 'false');

  const guidesList = document.getElementById('tree-guides');
  const guidesChevron = document.getElementById('chevron-guides');
  if (guidesList) guidesList.style.display = 'block';
  if (guidesChevron) guidesChevron.classList.add('expanded');

  state.expandedGuideKeys.add(docKey);
  await loadStudioGuides();

  // On desktop, open side-by-side in Split Screen so the manuscript stays untouched on the left
  const targetPane = window.innerWidth > 900 ? 'secondary' : 'primary';
  await selectGuide(docKey, sectionIndex, targetPane);
}
