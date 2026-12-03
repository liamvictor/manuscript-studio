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
  getDirectoryHandle,
  removeDirectoryHandle,
  saveGitHubConfig,
  getGitHubConfig,
  removeGitHubConfig
} from './db.js';

import {
  EditorInstance,
  calculateWordCount,
  renderDocMarkdown
} from './editor.js';

import {
  isFileSystemAccessSupported,
  pickAndLinkDirectory,
  inspectDirectoryForManuscript,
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

// Application Version (displayed in the top navigation bar)
export const APP_VERSION = '1.3.2';

// Application State
const state = {
  currentProject: null,
  allItems: [],
  selectedItemId: null,
  splitActive: false,
  activePaneTarget: 'primary', // 'primary' | 'secondary'
  secondaryItemId: null,
  expandedFolderIds: new Set(),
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
  setupTopBarEvents();
  setupNavigatorGlobalEvents();
  setupKeyboardShortcuts();

  // Initialise Editors
  initEditors();

  // Load Database and Seed if empty
  await openDB();
  const initialProject = await seedInitialProjectIfEmpty();
  await loadProject(initialProject.id);
});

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
      await handleEditorSave(saveData);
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
      await handleEditorSave(saveData);
    },
    onStatsChange: (stats) => {
      document.getElementById('secondary-pane-stats').textContent = `${stats.words.toLocaleString('en-GB')} words`;
    },
    onRequestLink: (linkContext) => {
      openLinkModal(linkContext);
    }
  });

  // Track active pane on click/focus (use focusin so nested raw textareas & continuous bodies bubble)
  canvasPrimary.addEventListener('focusin', () => {
    state.activePaneTarget = 'primary';
    highlightActivePane();
  });
  canvasSecondary.addEventListener('focusin', () => {
    state.activePaneTarget = 'secondary';
    highlightActivePane();
  });
}

function highlightActivePane() {
  const p1 = document.getElementById('pane-primary');
  const p2 = document.getElementById('pane-secondary');
  if (!state.splitActive) {
    p1.style.outline = 'none';
    p2.style.outline = 'none';
    return;
  }
  if (state.activePaneTarget === 'primary') {
    p1.style.borderTop = '2px solid var(--accent-color)';
    p2.style.borderTop = 'none';
  } else {
    p2.style.borderTop = '2px solid var(--accent-color)';
    p1.style.borderTop = 'none';
  }
}

// -------------------------------------------------------------
// Project Management
// -------------------------------------------------------------

async function loadProject(projectId) {
  const project = await getProject(projectId);
  if (!project) return;

  state.currentProject = project;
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
    selectItem(firstDoc.id, 'primary');
  } else {
    primaryEditor.loadDocument(null);
  }

  updateGlobalManuscriptStats();
}

async function refreshNavigatorItems() {
  state.allItems = await getItemsByProject(state.currentProject.id);
  renderNavigatorTree();
  updateRootCounts();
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
  const totalWords = manuscriptDocs.reduce((acc, doc) => acc + calculateWordCount(doc.content || ''), 0);

  document.getElementById('stat-manuscript-total').textContent = `${totalWords.toLocaleString('en-GB')} words`;
  const readingTime = Math.ceil(totalWords / 225);
  document.getElementById('stat-reading-time').textContent = `${readingTime} min`;
}

// -------------------------------------------------------------
// Navigator Tree Rendering & Drag-and-Drop
// -------------------------------------------------------------

function renderNavigatorTree() {
  const query = state.searchQuery.toLowerCase().trim();

  renderTreeBranch('manuscript', document.getElementById('tree-manuscript'), query);
  renderTreeBranch('reference', document.getElementById('tree-reference'), query);
  renderTreeBranch('rubbish', document.getElementById('tree-rubbish'), query);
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

    for (const item of children) {
      if (query && !matchesSearch(item, branchItems, query)) {
        continue;
      }

      const li = document.createElement('li');
      li.className = 'navigator-item';
      li.setAttribute('data-id', item.id);
      li.setAttribute('draggable', 'true');

      const isExpanded = state.expandedFolderIds.has(item.id);
      const isSelected = state.selectedItemId === item.id;

      const row = document.createElement('div');
      row.className = `navigator-item-row ${isSelected ? 'selected' : ''}`;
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
      row.appendChild(title);
      row.appendChild(actions);

      // Click to select
      row.addEventListener('click', () => {
        selectItem(item.id, state.activePaneTarget);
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
  const item = await getItem(itemId);
  if (!item) return;

  if (targetPane === 'primary') {
    state.selectedItemId = itemId;
  } else {
    state.secondaryItemId = itemId;
  }

  const editor = targetPane === 'primary' ? primaryEditor : secondaryEditor;
  if (editor && editor.saveTimeout) {
    editor.saveNow();
  }
  const iconEl = document.getElementById(`${targetPane}-item-icon`);
  const titleEl = document.getElementById(`${targetPane}-item-title`);
  const modeBadgeEl = document.getElementById(`${targetPane}-pane-mode`);

  titleEl.textContent = item.title;

  if (item.type === 'folder') {
    iconEl.textContent = '📁';
    modeBadgeEl.textContent = 'Continuous View';
    // Collect all descendant documents
    const descendants = collectDescendantDocuments(item.id, item.root_type);
    editor.loadContinuousView(item, descendants);

    const folderWords = descendants.reduce((acc, d) => acc + calculateWordCount(d.content || ''), 0);
    document.getElementById('stat-active-section').textContent = `${folderWords.toLocaleString('en-GB')} words`;
  } else {
    iconEl.textContent = item.root_type === 'reference' ? '📝' : '📄';
    modeBadgeEl.textContent = 'Document';
    editor.loadDocument(item);

    // Calculate parent folder stats for status bar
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

async function handleEditorSave(saveData) {
  if (saveData.isContinuous) {
    for (const update of saveData.updates) {
      const doc = await getItem(update.id);
      if (doc) {
        doc.content = update.content;
        await saveItem(doc);
      }
    }
  } else if (saveData.item) {
    await saveItem(saveData.item);
  }

  await refreshNavigatorItems();
  updateGlobalManuscriptStats();
  triggerAutoGitSync();
}

// -------------------------------------------------------------
// Git Local Folder Sync Triggers
// -------------------------------------------------------------

let syncDebounceTimer = null;
let githubAutoPushTimer = null;

function triggerAutoGitSync() {
  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(async () => {
    const handle = await getDirectoryHandle(state.currentProject.id);
    if (handle) {
      const indicator = document.getElementById('sync-status-indicator');
      if (indicator) indicator.textContent = 'Syncing to disk…';
      try {
        await pushProjectToDisk(state.currentProject);
        if (indicator) indicator.textContent = 'Folder: Synced';
      } catch (e) {
        console.warn('Auto disk sync error:', e);
        if (indicator) indicator.textContent = 'Folder: Error';
      }
    }
  }, 1200);

  if (githubAutoPushTimer) clearTimeout(githubAutoPushTimer);
  githubAutoPushTimer = setTimeout(async () => {
    const ghConfig = await getGitHubConfig(state.currentProject.id);
    if (ghConfig && ghConfig.autoSync && ghConfig.token && ghConfig.owner && ghConfig.repo) {
      const ghIndicator = document.getElementById('github-status-indicator');
      if (ghIndicator) {
        ghIndicator.textContent = 'GitHub: Syncing…';
        ghIndicator.className = 'status-badge saving';
      }
      try {
        const res = await pushProjectToGitHub(state.currentProject, ghConfig);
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
        if (ghIndicator) {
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

async function updateFolderSyncStatus() {
  const indicator = document.getElementById('sync-status-indicator');
  const syncBtnLabel = document.getElementById('sync-btn-label');
  const handle = await getDirectoryHandle(state.currentProject.id);

  if (handle) {
    indicator.textContent = 'Folder: Linked';
    indicator.className = 'status-badge saved';
    syncBtnLabel.textContent = 'Git Synced';
  } else {
    indicator.textContent = 'Folder: Unlinked';
    indicator.className = 'status-badge';
    syncBtnLabel.textContent = 'Link Local Folder';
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

  // Help & User Guide Modal
  const helpBtn = document.getElementById('btn-help-modal');
  if (helpBtn) {
    helpBtn.addEventListener('click', () => {
      openHelpModal();
    });
  }
}

function toggleSplitScreen() {
  state.splitActive = !state.splitActive;
  const paneSecondary = document.getElementById('pane-secondary');
  const splitBtn = document.getElementById('btn-toggle-split');

  if (state.splitActive) {
    paneSecondary.style.display = 'flex';
    splitBtn.classList.add('active');

    // If secondary has no item yet, select a Reference note or second document
    if (!state.secondaryItemId) {
      const referenceItem = state.allItems.find(i => i.root_type === 'reference' && i.type === 'document') || state.allItems[1];
      if (referenceItem) {
        selectItem(referenceItem.id, 'secondary');
      }
    }
  } else {
    paneSecondary.style.display = 'none';
    splitBtn.classList.remove('active');
    state.activePaneTarget = 'primary';
  }

  highlightActivePane();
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

    if (modifier && e.key === '\\') {
      e.preventDefault();
      toggleSplitScreen();
    } else if (modifier && e.shiftKey && (e.key === 'm' || e.key === 'M')) {
      e.preventDefault();
      const targetEditor = state.activePaneTarget === 'secondary' && state.splitActive
        ? secondaryEditor
        : primaryEditor;
      if (targetEditor) targetEditor.toggleMode();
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
      openHelpModal();
    }
  });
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
  const projects = await getAllProjects();
  const safeHtml = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let listHtml = '<div style="margin-bottom: 20px;"><h4>Your Projects</h4><ul style="list-style: none; margin-top: 8px;">';

  projects.forEach(p => {
    const isActive = p.id === state.currentProject.id;
    listHtml += `
      <li style="display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; background: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 6px; margin-bottom: 6px;">
        <div>
          <strong>${safeHtml(p.title)}</strong>
          <span style="font-size: 0.75rem; color: var(--text-muted); margin-left: 8px;">${new Date(p.updated_at).toLocaleDateString('en-GB')}</span>
          ${isActive ? '<span class="status-badge saved" style="margin-left: 6px;">Active</span>' : ''}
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
    openHelpModal('sync-architecture.md');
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

// 2. Folder Synchronisation Modal
function openExistingFolderChoiceModal(dirHandle, info) {
  const safeText = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const titleLine = info.manifestTitle
    ? `<p style="margin: 6px 0;"><strong>Detected project:</strong> ${safeText(info.manifestTitle)}</p>`
    : '';
  const summaryParts = [];
  if (info.manuscriptFiles > 0) summaryParts.push(`${info.manuscriptFiles} Manuscript file${info.manuscriptFiles === 1 ? '' : 's'}`);
  if (info.referenceFiles > 0) summaryParts.push(`${info.referenceFiles} Reference file${info.referenceFiles === 1 ? '' : 's'}`);
  if (info.hasManifest) summaryParts.push('manuscript.json manifest');
  const summaryText = summaryParts.length > 0 ? summaryParts.join(', ') : `${info.totalFolders} folder(s)`;

  const bodyHtml = `
    <div style="font-size: 0.9rem; line-height: 1.6; color: var(--text-main);">
      <div style="padding: 10px 12px; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 6px; margin-bottom: 12px;">
        <strong>Existing files detected in "${safeText(dirHandle.name)}"</strong>
        ${titleLine}
        <p style="margin: 4px 0 0; font-size: 0.85rem; color: var(--text-muted);">Found: ${safeText(summaryText)}</p>
      </div>
      <p><strong>Nothing on disk has been modified yet.</strong> Choose how you would like to synchronise this folder with <strong>${safeText(state.currentProject.title)}</strong>:</p>
      <ul style="margin: 8px 0 0 18px; font-size: 0.85rem; color: var(--text-muted);">
        <li><strong>Pull from Disk (Recommended):</strong> Loads the folder's Manuscript and Reference hierarchy into this project (Rubbish is kept untouched).</li>
        <li><strong>Keep Linked Only:</strong> Links the folder without reading or writing yet.</li>
        <li><strong>Overwrite Disk:</strong> Replaces the folder's Manuscript and Reference files with this project's current contents.</li>
      </ul>
    </div>
  `;

  renderModal('Existing Manuscript Folder Detected', bodyHtml, [
    {
      label: '⬇️ Pull from Disk (Recommended)',
      primary: true,
      onClick: async () => {
        if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
        const res = await pullProjectFromDisk(state.currentProject);
        if (res.success) {
          closeModal();
          await loadProject(state.currentProject.id);
          alert(`Loaded ${res.fileCount} file${res.fileCount === 1 ? '' : 's'} from "${dirHandle.name}".`);
        } else {
          alert(`Pull error: ${res.reason}`);
        }
      }
    },
    {
      label: 'Keep Linked Only',
      primary: false,
      onClick: () => {
        closeModal();
        updateFolderSyncStatus();
      }
    },
    {
      label: '⬆️ Overwrite Disk',
      primary: false,
      onClick: async () => {
        if (!confirm(`Overwrite existing files inside "${dirHandle.name}" with "${state.currentProject.title}"? Existing Manuscript and Reference files on disk that are not in this project will be removed.`)) {
          return;
        }
        const res = await pushProjectToDisk(state.currentProject);
        if (res.success) {
          closeModal();
          updateFolderSyncStatus();
          alert('Project pushed to disk.');
        } else {
          alert(`Synchronisation error: ${res.reason}`);
        }
      }
    },
    {
      label: 'Unlink & Cancel',
      primary: false,
      onClick: async () => {
        await removeDirectoryHandle(state.currentProject.id);
        await updateFolderSyncStatus();
        closeModal();
      }
    }
  ]);
}

async function openFolderSyncModal() {
  const isSupported = isFileSystemAccessSupported();
  const dirHandle = await getDirectoryHandle(state.currentProject.id);

  let bodyHtml = `
    <div style="font-size: 0.9rem; line-height: 1.6; color: var(--text-main);">
      <p>Local Folder Synchronisation mirrors your active project to a local directory as clean, human-readable Markdown (<code>.md</code>) files inside numbered folders, plus a <code>manuscript.json</code> manifest for exact folder titles.</p>
      <div style="margin: 14px 0; padding: 12px; background: var(--bg-secondary); border-radius: 6px; font-family: var(--font-mono); font-size: 0.8rem;">
        ${state.currentProject.title}/<br>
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
  } else if (dirHandle) {
    bodyHtml += `
      <div style="padding: 10px; background: var(--success-light); color: var(--success-color); border-radius: 6px; font-weight: 500; margin-bottom: 12px;">
        ✓ Linked to local folder: <strong>${dirHandle.name}</strong>
      </div>
      <p>Changes in your Navigator are automatically written to disk. You can also trigger an immediate push or pull external edits below.</p>
    `;
  } else {
    bodyHtml += `
      <p>No local directory is currently linked. Choose an empty folder to export to disk, or choose an existing Manuscript Studio folder to pull its files safely without overwriting them.</p>
    `;
  }

  bodyHtml += '</div>';

  const buttons = [];

  if (isSupported) {
    if (dirHandle) {
      buttons.push({
        label: 'Push Now (Save to Disk)',
        primary: true,
        onClick: async () => {
          const res = await pushProjectToDisk(state.currentProject);
          if (res.success) {
            alert('Project successfully synchronised to disk.');
            closeModal();
            updateFolderSyncStatus();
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
            if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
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
        label: 'Unlink Folder',
        primary: false,
        onClick: async () => {
          await removeDirectoryHandle(state.currentProject.id);
          updateFolderSyncStatus();
          closeModal();
        }
      });
    } else {
      buttons.push({
        label: 'Select & Link Folder',
        primary: true,
        onClick: async () => {
          try {
            if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
            const pickedHandle = await pickAndLinkDirectory(state.currentProject.id);
            const info = await inspectDirectoryForManuscript(pickedHandle);
            await updateFolderSyncStatus();

            if (info.hasExistingContent) {
              openExistingFolderChoiceModal(pickedHandle, info);
              return;
            }

            await pushProjectToDisk(state.currentProject);
            await updateFolderSyncStatus();
            closeModal();
            alert('Folder successfully linked and initialised with manuscript files!');
          } catch (e) {
            if (e?.name === 'AbortError') return;
            alert(e.message);
          }
        }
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

// 6. In-App Documentation & User Guide Modal
const DOC_FILES = [
  { key: 'quick', label: '⚡ Quick Start & Shortcuts', file: null, title: 'Manuscript Studio Quick Start' },
  { key: 'user-guide.md', label: '📘 User Guide', file: 'user-guide.md', title: 'Manuscript Studio User Guide' },
  { key: 'sync-architecture.md', label: '☁️ Sync & Collaboration', file: 'sync-architecture.md', title: 'Sync & Collaboration Architecture' },
  { key: 'readme.md', label: '📄 Project Overview', file: 'readme.md', title: 'Manuscript Studio Overview' }
];
const docMarkdownCache = new Map();

async function loadDocMarkdownFile(filename) {
  if (docMarkdownCache.has(filename)) {
    return docMarkdownCache.get(filename);
  }
  const res = await fetch(`./${filename}`);
  if (!res.ok) {
    throw new Error(`Could not load ${filename} (HTTP ${res.status})`);
  }
  const text = await res.text();
  docMarkdownCache.set(filename, text);
  return text;
}

function getQuickStartHtml() {
  return `
    <div style="font-size: 0.92rem; line-height: 1.6; color: var(--text-main);">
      <!-- Quick Overview -->
      <div style="padding: 12px 14px; background: var(--accent-light); border-radius: 8px; margin-bottom: 18px; border-left: 4px solid var(--accent-color);">
        <strong>Manuscript Studio</strong> is a fast, local-first writing environment built for long manuscripts, novels, and non-fiction books. All projects are cached locally in IndexedDB and can sync across PC and phone via <strong>Direct GitHub Sync</strong> or desktop local folders.
      </div>

      <!-- Section 1: The Navigator -->
      <div style="margin-bottom: 18px;">
        <h4 style="font-size: 1.05rem; margin-bottom: 6px;">1. The Navigator & Project Hierarchy</h4>
        <ul style="padding-left: 20px; margin-bottom: 8px;">
          <li><strong>Manuscript:</strong> Holds the parts, chapters, and pages of your book. Only items in Manuscript are included when exporting.</li>
          <li><strong>Reference:</strong> Outlines, character sheets, world-building lore, timelines, and background notes. Kept separate from your draft but easily viewable side-by-side.</li>
          <li><strong>Rubbish:</strong> Recoverable holding area for discarded pages. Items can be restored at any time or emptied permanently.</li>
          <li><strong>Drag-and-Drop:</strong> Drag items up or down to reorder, or drop them directly into folders to nest them.</li>
          <li><strong>Inline Renaming:</strong> Double-click any title in the Navigator (or click the ✏️ pencil icon) to rename.</li>
        </ul>
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 16px 0;">

      <!-- Section 2: Writing & Split-Screen -->
      <div style="margin-bottom: 18px;">
        <h4 style="font-size: 1.05rem; margin-bottom: 6px;">2. Writing, Continuous View & Split Screen</h4>
        <ul style="padding-left: 20px; margin-bottom: 8px;">
          <li><strong>Distraction-Free Editor:</strong> Supports Bold, Italic, Headings (H1/H2/H3), Blockquotes, lists, links (<code>Ctrl+K</code>, Markdown <code>[text](https://...)</code>, or automatic <code>https://</code> links), and scene breaks (<code>***</code>). Content is saved automatically as clean Markdown.</li>
          <li><strong>Continuous View:</strong> Click any Chapter folder or Part folder to view and edit all its child pages stacked vertically in a single continuous canvas.</li>
          <li><strong>Split-Screen Workspace (<code>Ctrl+\\</code>):</strong> Click the <strong>◫ Split Screen</strong> button in the top bar to open two independent panes side-by-side (e.g. drafting on the left while reading Reference notes on the right).</li>
        </ul>
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 16px 0;">

      <!-- Section 3: Sync, Multi-Device & Import/Export -->
      <div style="margin-bottom: 18px;">
        <h4 style="font-size: 1.05rem; margin-bottom: 6px;">3. GitHub Sync, Local Folder Sync & Importers</h4>
        <ul style="padding-left: 20px; margin-bottom: 8px;">
          <li><strong>Direct GitHub Sync (PC & Mobile):</strong> Click <strong>☁️ GitHub Sync</strong> in the top bar to push and pull clean Markdown files directly with a GitHub repository on any computer or phone—with conflict protection and branch support for collaborators. See the <a href="#" data-doc-file="sync-architecture.md">Sync &amp; Collaboration</a> tab for full details.</li>
          <li><strong>Link Local Folder (Desktop):</strong> Click <strong>Link Local Folder</strong> in the top bar to mirror your active project into clean numbered Markdown files on disk (e.g. <code>Manuscript/01-chapter-one/01-page.md</code>) for local Git workflows.</li>
          <li><strong>File Importer:</strong> Import <code>.md</code> and <code>.txt</code> files with automatic heading splitting, or import entire Scrivener <code>.scriv</code> projects with XML manifest and RTF parsing.</li>
          <li><strong>Export:</strong> Export your manuscript to <strong>Print / PDF</strong>, <strong>Markdown</strong>, <strong>HTML</strong>, or <strong>Plain Text</strong> with customisable typography and chapter page breaks.</li>
        </ul>
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 16px 0;">

      <!-- Section 4: Storage & File Sizes -->
      <div style="margin-bottom: 18px;">
        <h4 style="font-size: 1.05rem; margin-bottom: 6px;">4. File Sizes & Performance (Typical 300-Page Novel)</h4>
        <ul style="padding-left: 20px; margin-bottom: 8px;">
          <li><strong>Plain Markdown / IndexedDB:</strong> A 300-page novel (~75,000–90,000 words) takes roughly <strong>450–550 KB</strong> of raw Markdown and <strong>under 1 MB</strong> in IndexedDB (browsers typically allow gigabytes per site).</li>
          <li><strong>Browser Performance:</strong> Individual pages/chapters (~1,500–4,000 words) edit instantaneously; even a full 90,000-word manuscript in Continuous View uses only a few MB of RAM.</li>
          <li><strong>GitHub Repository:</strong> Compresses to <strong>~200–250 KB</strong> initially and stays around <strong>2–10 MB</strong> even after 500+ revision commits. See the <a href="#" data-doc-file="sync-architecture.md">Sync &amp; Collaboration</a> tab for the full breakdown.</li>
        </ul>
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 16px 0;">

      <!-- Section 5: Keyboard Shortcuts -->
      <div>
        <h4 style="font-size: 1.05rem; margin-bottom: 8px;">5. Keyboard Shortcuts</h4>
        <div class="doc-table-wrap">
          <table class="doc-table">
            <thead>
              <tr>
                <th>Action</th>
                <th>Shortcut</th>
              </tr>
            </thead>
            <tbody>
              <tr><td>Add New Page</td><td><code>Ctrl + N</code> (or <code>Cmd + N</code>)</td></tr>
              <tr><td>Toggle Split-Screen</td><td><code>Ctrl + \\</code> (or <code>Cmd + \\</code>)</td></tr>
              <tr><td>Bold / Italic / Underline</td><td><code>Ctrl + B</code> / <code>Ctrl + I</code> / <code>Ctrl + U</code></td></tr>
              <tr><td>Insert / Edit Link</td><td><code>Ctrl + K</code> (or <code>Cmd + K</code>)</td></tr>
              <tr><td>Headings (H1 / H2 / H3)</td><td><code>Ctrl + 1</code> / <code>Ctrl + 2</code> / <code>Ctrl + 3</code></td></tr>
              <tr><td>Increase / Decrease Font Size</td><td><code>Ctrl + =</code> / <code>Ctrl + -</code></td></tr>
              <tr><td>Force Immediate Save</td><td><code>Ctrl + S</code></td></tr>
              <tr><td>Open Documentation &amp; Help</td><td><code>F1</code></td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

function openHelpModal(initialTab = 'quick') {
  let activeTabKey = DOC_FILES.some(d => d.key === initialTab) ? initialTab : 'quick';

  const tabsHtml = DOC_FILES.map(doc => `
    <button type="button" class="doc-tab-btn ${doc.key === activeTabKey ? 'active' : ''}" data-doc-tab="${doc.key}">
      ${doc.label}
    </button>
  `).join('');

  const bodyHtml = `
    <div>
      <div class="doc-tabs" id="doc-tabs-bar">${tabsHtml}</div>
      <div class="doc-viewer" id="doc-viewer-content">Loading documentation…</div>
    </div>
  `;

  renderModal('Documentation & User Guide', bodyHtml, [
    {
      label: 'Save Doc to Reference',
      primary: false,
      onClick: async () => {
        const activeMeta = DOC_FILES.find(d => d.key === activeTabKey) || DOC_FILES[1];
        const targetFile = activeMeta.file || 'user-guide.md';
        const targetTitle = activeMeta.file ? activeMeta.title : 'Manuscript Studio User Guide';
        try {
          const mdContent = await loadDocMarkdownFile(targetFile);
          const guideDoc = await createItem({
            projectId: state.currentProject.id,
            parentId: null,
            rootType: 'reference',
            type: 'document',
            title: targetTitle,
            content: mdContent
          });
          await refreshNavigatorItems();
          selectItem(guideDoc.id, state.activePaneTarget);
          closeModal();
          alert(`Added "${targetTitle}" to your Reference section for side-by-side viewing.`);
        } catch (err) {
          alert(`Could not load ${targetFile}: ${err.message}`);
        }
      }
    },
    {
      label: 'Close',
      primary: true,
      onClick: closeModal
    }
  ], { wide: true });

  const viewerEl = document.getElementById('doc-viewer-content');
  const tabBtns = document.querySelectorAll('[data-doc-tab]');

  const activateTab = async (tabKey) => {
    activeTabKey = DOC_FILES.some(d => d.key === tabKey) ? tabKey : 'quick';
    tabBtns.forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-doc-tab') === activeTabKey);
    });

    const meta = DOC_FILES.find(d => d.key === activeTabKey);
    if (!meta || !meta.file) {
      viewerEl.innerHTML = getQuickStartHtml();
      return;
    }

    viewerEl.innerHTML = `<p style="color: var(--text-muted);">Loading <code>${meta.file}</code>…</p>`;
    try {
      const md = await loadDocMarkdownFile(meta.file);
      viewerEl.innerHTML = renderDocMarkdown(md);
    } catch (err) {
      viewerEl.innerHTML = `
        <div style="padding: 12px; border-radius: 6px; border: 1px solid var(--border-color); background: var(--bg-primary);">
          <p><strong>Could not load <code>${meta.file}</code> automatically.</strong></p>
          <p style="font-size: 0.85rem; color: var(--text-muted);">Serve Manuscript Studio over a local HTTP server (e.g. <code>python3 -m http.server 8080</code>) or GitHub Pages so bundled Markdown docs can be loaded offline and displayed here.</p>
        </div>
      `;
    }
  };

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      activateTab(btn.getAttribute('data-doc-tab'));
    });
  });

  // Intercept internal cross-doc links like [sync-architecture.md](sync-architecture.md)
  viewerEl.addEventListener('click', (e) => {
    const docLink = e.target.closest('a[data-doc-file]');
    if (docLink) {
      e.preventDefault();
      activateTab(docLink.getAttribute('data-doc-file'));
    }
  });

  activateTab(activeTabKey);
}
