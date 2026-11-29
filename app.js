/**
 * app.js - Main Application Orchestrator
 * Integrates Binder, WYSIWYG Editor, Split Screen, Drag-and-Drop, Git Sync, and Modals.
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
  moveToTrash,
  restoreFromTrash,
  emptyTrash,
  deleteItemPermanently,
  duplicateItem,
  seedInitialProjectIfEmpty,
  getDirectoryHandle,
  removeDirectoryHandle
} from './db.js';

import {
  EditorInstance,
  calculateWordCount,
  calculateStats
} from './editor.js';

import {
  isFileSystemAccessSupported,
  pickAndLinkDirectory,
  pushProjectToDisk,
  pullProjectFromDisk
} from './fs-sync.js';

import {
  parseMarkdownToTree,
  insertParsedTreeIntoProject,
  parseScrivenerFiles,
  exportProjectToJson,
  importProjectFromJson
} from './importer.js';

import {
  getFlattenedManuscriptItems,
  compileManuscript,
  downloadFile,
  triggerPrintPdf
} from './compiler.js';

// Application State
const state = {
  currentProject: null,
  allItems: [],
  selectedItemId: null,
  splitActive: false,
  activePaneTarget: 'primary', // 'primary' | 'secondary'
  secondaryItemId: null,
  expandedFolderIds: new Set(['root_manuscript', 'root_research']),
  searchQuery: '',
  theme: localStorage.getItem('manuscript_theme') || 'light',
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
  editorFont: 'serif',
  editorFontSize: 20,
  editorLineHeight: 1.8
};

function getStoredTypography() {
  try {
    const raw = localStorage.getItem('manuscript_typography_v3');
    if (raw) return { ...typographyDefaults, ...JSON.parse(raw) };

    const legacy = localStorage.getItem('manuscript_typography_v2') || localStorage.getItem('manuscript_typography');
    if (legacy) {
      const parsed = JSON.parse(legacy);
      const migrated = {
        ...typographyDefaults,
        ...parsed,
        uiFont: 'system', // Default interface font is sans-serif
        uiFontSize: parsed.uiFontSize || 15,
        editorFontSize: parsed.editorFontSize || 20
      };
      localStorage.setItem('manuscript_typography_v3', JSON.stringify(migrated));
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
  localStorage.setItem('manuscript_typography', JSON.stringify(state.typography));
  localStorage.setItem('manuscript_typography_v2', JSON.stringify(state.typography));
  localStorage.setItem('manuscript_typography_v3', JSON.stringify(state.typography));

  const root = document.documentElement;
  const uiFontVal = FONT_MAP.ui[state.typography.uiFont] || FONT_MAP.ui.system;
  const editorFontVal = FONT_MAP.editor[state.typography.editorFont] || FONT_MAP.editor.serif;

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

export function changeUiFontSize(delta) {
  const current = state.typography.uiFontSize || 14;
  const next = Math.max(11, Math.min(22, current + delta));
  applyTypography({ uiFontSize: next });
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
  setupBinderGlobalEvents();
  setupKeyboardShortcuts();

  // Initialise Editors
  initEditors();

  // Load Database and Seed if empty
  await openDB();
  const initialProject = await seedInitialProjectIfEmpty();
  await loadProject(initialProject.id);
});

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
    onSave: async (saveData) => {
      await handleEditorSave(saveData);
    },
    onStatsChange: (stats) => {
      document.getElementById('primary-pane-stats').textContent = `${stats.words.toLocaleString('en-GB')} words`;
      document.getElementById('stat-active-page').textContent = `${stats.words.toLocaleString('en-GB')} words`;
      updateGlobalManuscriptStats();
    }
  });

  const canvasSecondary = document.getElementById('canvas-secondary');
  const toolbarSecondary = document.getElementById('toolbar-secondary');

  secondaryEditor = new EditorInstance({
    containerEl: canvasSecondary,
    toolbarEl: toolbarSecondary,
    onSave: async (saveData) => {
      await handleEditorSave(saveData);
    },
    onStatsChange: (stats) => {
      document.getElementById('secondary-pane-stats').textContent = `${stats.words.toLocaleString('en-GB')} words`;
    }
  });

  // Track active pane on click/focus
  canvasPrimary.addEventListener('focus', () => {
    state.activePaneTarget = 'primary';
    highlightActivePane();
  });
  canvasSecondary.addEventListener('focus', () => {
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

  await refreshBinderItems();

  // Check Local Folder link status
  await updateFolderSyncStatus();

  // Select first available manuscript document or folder
  const manuscriptItems = state.allItems.filter(i => i.root_type === 'manuscript');
  const firstDoc = manuscriptItems.find(i => i.type === 'document') || manuscriptItems[0];
  if (firstDoc) {
    selectItem(firstDoc.id, 'primary');
  } else {
    primaryEditor.loadDocument(null);
  }

  updateGlobalManuscriptStats();
}

async function refreshBinderItems() {
  state.allItems = await getItemsByProject(state.currentProject.id);
  renderBinderTree();
  updateRootCounts();
}

function updateRootCounts() {
  const manuscriptCount = state.allItems.filter(i => i.root_type === 'manuscript' && i.type === 'document').length;
  const researchCount = state.allItems.filter(i => i.root_type === 'research' && i.type === 'document').length;
  const trashCount = state.allItems.filter(i => i.root_type === 'trash').length;

  document.getElementById('count-manuscript').textContent = manuscriptCount;
  document.getElementById('count-research').textContent = researchCount;
  document.getElementById('count-trash').textContent = trashCount;
}

function updateGlobalManuscriptStats() {
  const manuscriptDocs = state.allItems.filter(i => i.root_type === 'manuscript' && i.type === 'document');
  const totalWords = manuscriptDocs.reduce((acc, doc) => acc + calculateWordCount(doc.content || ''), 0);

  document.getElementById('stat-manuscript-total').textContent = `${totalWords.toLocaleString('en-GB')} words`;
  const readingTime = Math.ceil(totalWords / 225);
  document.getElementById('stat-reading-time').textContent = `${readingTime} min`;
}

// -------------------------------------------------------------
// Binder Tree Rendering & Drag-and-Drop
// -------------------------------------------------------------

function renderBinderTree() {
  const query = state.searchQuery.toLowerCase().trim();

  renderTreeBranch('manuscript', document.getElementById('tree-manuscript'), query);
  renderTreeBranch('research', document.getElementById('tree-research'), query);
  renderTreeBranch('trash', document.getElementById('tree-trash'), query);
}

function renderTreeBranch(rootType, containerEl, query = '') {
  containerEl.innerHTML = '';

  const branchItems = state.allItems.filter(i => i.root_type === rootType);

  function buildSubtree(parentId, depth = 0) {
    const children = branchItems
      .filter(i => i.parent_id === parentId)
      .sort((a, b) => a.sort_order - b.sort_order);

    const ul = document.createElement('ul');
    ul.className = 'binder-node-list';

    for (const item of children) {
      if (query && !matchesSearch(item, branchItems, query)) {
        continue;
      }

      const li = document.createElement('li');
      li.className = 'binder-item';
      li.setAttribute('data-id', item.id);
      li.setAttribute('draggable', 'true');

      const isExpanded = state.expandedFolderIds.has(item.id);
      const isSelected = state.selectedItemId === item.id;
      const childCount = branchItems.filter(i => i.parent_id === item.id).length;

      const row = document.createElement('div');
      row.className = `binder-item-row ${isSelected ? 'selected' : ''}`;
      row.style.paddingLeft = `${10 + depth * 16}px`;

      // Chevron
      const chevron = document.createElement('span');
      chevron.className = `binder-chevron ${item.type === 'folder' ? (isExpanded ? 'expanded' : '') : 'hidden'}`;
      chevron.textContent = '▶';
      chevron.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.expandedFolderIds.has(item.id)) {
          state.expandedFolderIds.delete(item.id);
        } else {
          state.expandedFolderIds.add(item.id);
        }
        renderBinderTree();
      });

      // Icon
      const icon = document.createElement('span');
      icon.className = 'binder-item-icon';
      if (item.type === 'folder') {
        icon.textContent = isExpanded ? '📂' : '📁';
      } else {
        icon.textContent = rootType === 'research' ? '📝' : '📄';
      }

      // Title
      const title = document.createElement('span');
      title.className = 'binder-item-title';
      title.textContent = item.title;
      title.title = item.title;

      // Inline Action Buttons
      const actions = document.createElement('div');
      actions.className = 'binder-item-actions';

      if (rootType === 'trash') {
        const restoreBtn = document.createElement('button');
        restoreBtn.className = 'binder-item-action-btn';
        restoreBtn.title = 'Restore item';
        restoreBtn.textContent = '↩';
        restoreBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await restoreFromTrash(item.id);
          await refreshBinderItems();
          triggerAutoGitSync();
        });
        actions.appendChild(restoreBtn);

        const permDelBtn = document.createElement('button');
        permDelBtn.className = 'binder-item-action-btn';
        permDelBtn.title = 'Delete permanently';
        permDelBtn.textContent = '✕';
        permDelBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (confirm(`Permanently delete "${item.title}"? This cannot be undone.`)) {
            await deleteItemPermanently(item.id);
            await refreshBinderItems();
          }
        });
        actions.appendChild(permDelBtn);
      } else {
        if (item.type === 'folder') {
          const addDocBtn = document.createElement('button');
          addDocBtn.className = 'binder-item-action-btn';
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
              title: 'Untitled Scene'
            });
            await refreshBinderItems();
            selectItem(newDoc.id, state.activePaneTarget);
            triggerAutoGitSync();
          });
          actions.appendChild(addDocBtn);
        }

        const renameBtn = document.createElement('button');
        renameBtn.className = 'binder-item-action-btn';
        renameBtn.title = 'Rename item';
        renameBtn.textContent = '✏️';
        renameBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          startInlineRename(item, title);
        });
        actions.appendChild(renameBtn);

        const dupBtn = document.createElement('button');
        dupBtn.className = 'binder-item-action-btn';
        dupBtn.title = 'Duplicate item';
        dupBtn.textContent = '📋';
        dupBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const clone = await duplicateItem(item.id);
          await refreshBinderItems();
          if (clone) selectItem(clone.id, state.activePaneTarget);
          triggerAutoGitSync();
        });
        actions.appendChild(dupBtn);

        const trashBtn = document.createElement('button');
        trashBtn.className = 'binder-item-action-btn';
        trashBtn.title = 'Move to Trash';
        trashBtn.textContent = '🗑️';
        trashBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await moveToTrash(item.id);
          await refreshBinderItems();
          triggerAutoGitSync();
        });
        actions.appendChild(trashBtn);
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
        if (rootType !== 'trash') {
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
  input.className = 'binder-search-input';
  input.value = currentTitle;
  input.style.padding = '2px 4px';
  input.style.fontSize = '0.85rem';

  const finishRename = async () => {
    const newTitle = input.value.trim() || 'Untitled';
    if (newTitle !== currentTitle) {
      item.title = newTitle;
      await saveItem(item);
      await refreshBinderItems();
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
    await refreshBinderItems();
    triggerAutoGitSync();
  });
}

function clearDragClasses() {
  document.querySelectorAll('.drag-over-top, .drag-over-bottom, .drag-over-inside').forEach(el => {
    el.classList.remove('drag-over-top', 'drag-over-bottom', 'drag-over-inside');
  });
}

// -------------------------------------------------------------
// Document Selection & Scrivenings Mode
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
  const iconEl = document.getElementById(`${targetPane}-item-icon`);
  const titleEl = document.getElementById(`${targetPane}-item-title`);
  const modeBadgeEl = document.getElementById(`${targetPane}-pane-mode`);

  titleEl.textContent = item.title;

  if (item.type === 'folder') {
    iconEl.textContent = '📁';
    modeBadgeEl.textContent = 'Scrivenings';
    // Collect all descendant documents
    const descendants = collectDescendantDocuments(item.id, item.root_type);
    editor.loadScrivenings(item, descendants);

    const folderWords = descendants.reduce((acc, d) => acc + calculateWordCount(d.content || ''), 0);
    document.getElementById('stat-active-section').textContent = `${folderWords.toLocaleString('en-GB')} words`;
  } else {
    iconEl.textContent = item.root_type === 'research' ? '📝' : '📄';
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

  renderBinderTree();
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
  if (saveData.isScrivenings) {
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

  await refreshBinderItems();
  updateGlobalManuscriptStats();
  triggerAutoGitSync();
}

// -------------------------------------------------------------
// Git Local Folder Sync Triggers
// -------------------------------------------------------------

let syncDebounceTimer = null;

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
  // Brand Logo click
  document.getElementById('brand-logo-btn').addEventListener('click', () => {
    alert(`Manuscript Studio v1.0\nPersonal offline-first writing application.\nActive Project: ${state.currentProject.title}`);
  });

  // Project Switcher
  document.getElementById('project-selector-btn').addEventListener('click', () => {
    openProjectModal();
  });

  // Split-Screen Toggle
  const splitBtn = document.getElementById('btn-toggle-split');
  splitBtn.addEventListener('click', toggleSplitScreen);
  document.getElementById('btn-close-split').addEventListener('click', toggleSplitScreen);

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

    // If secondary has no item yet, select a research note or second document
    if (!state.secondaryItemId) {
      const researchItem = state.allItems.find(i => i.root_type === 'research') || state.allItems[1];
      if (researchItem) {
        selectItem(researchItem.id, 'secondary');
      }
    }
  } else {
    paneSecondary.style.display = 'none';
    splitBtn.classList.remove('active');
    state.activePaneTarget = 'primary';
  }

  highlightActivePane();
}

function setupBinderGlobalEvents() {
  // Binder Fonts & Appearance Button
  const binderFontsBtn = document.getElementById('btn-binder-fonts');
  if (binderFontsBtn) {
    binderFontsBtn.addEventListener('click', () => {
      openTypographyModal();
    });
  }

  // Search filter
  const searchInput = document.getElementById('binder-search');
  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderBinderTree();
  });

  // + Page Button
  document.getElementById('btn-add-page').addEventListener('click', async () => {
    const targetParentId = getTargetParentForNewItem();
    const newDoc = await createItem({
      projectId: state.currentProject.id,
      parentId: targetParentId,
      rootType: 'manuscript',
      type: 'document',
      title: 'New Scene'
    });
    if (targetParentId) state.expandedFolderIds.add(targetParentId);
    await refreshBinderItems();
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
    await refreshBinderItems();
    selectItem(newFolder.id, state.activePaneTarget);
    triggerAutoGitSync();
  });

  // Empty Trash Button
  document.getElementById('btn-empty-trash').addEventListener('click', async (e) => {
    e.stopPropagation();
    if (confirm('Permanently empty all items in the Trash? This cannot be undone.')) {
      await emptyTrash(state.currentProject.id);
      await refreshBinderItems();
    }
  });

  // Root Headers toggle expand
  setupRootHeaderToggle('manuscript');
  setupRootHeaderToggle('research');
  setupRootHeaderToggle('trash');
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
    if (e.target.closest('#btn-empty-trash')) return;

    const isVisible = list.style.display !== 'none';
    if (isVisible) {
      list.style.display = 'none';
      chevron.classList.remove('expanded');
    } else {
      list.style.display = 'block';
      chevron.classList.add('expanded');
    }
  });

  // Double click root header opens scrivenings for entire root!
  header.addEventListener('dblclick', () => {
    const docs = state.allItems.filter(i => i.root_type === rootType && i.type === 'document');
    primaryEditor.loadScrivenings({ title: `${rootType.toUpperCase()} (All Content)` }, docs);
  });
}

function setupKeyboardShortcuts() {
  window.addEventListener('keydown', (e) => {
    const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
    const modifier = isMac ? e.metaKey : e.ctrlKey;

    if (modifier && e.key === '\\') {
      e.preventDefault();
      toggleSplitScreen();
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

function renderModal(title, bodyHtml, footerButtons = []) {
  const container = document.getElementById('modal-container');
  container.innerHTML = `
    <div class="modal-overlay" id="active-modal-overlay">
      <div class="modal-dialog">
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
async function openProjectModal() {
  const projects = await getAllProjects();
  let listHtml = '<div style="margin-bottom: 20px;"><h4>Your Projects</h4><ul style="list-style: none; margin-top: 8px;">';

  projects.forEach(p => {
    const isActive = p.id === state.currentProject.id;
    listHtml += `
      <li style="display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; background: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 6px; margin-bottom: 6px;">
        <div>
          <strong>${p.title}</strong>
          <span style="font-size: 0.75rem; color: var(--text-muted); margin-left: 8px;">${new Date(p.updated_at).toLocaleDateString('en-GB')}</span>
          ${isActive ? '<span class="status-badge saved" style="margin-left: 6px;">Active</span>' : ''}
        </div>
        <div style="display: flex; gap: 6px;">
          ${!isActive ? `<button class="nav-btn" data-switch-id="${p.id}">Switch</button>` : ''}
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
      <input type="text" id="new-project-title-input" class="form-control" placeholder="e.g., The Clockwork Sovereign" />
    </div>
    <div class="form-group">
      <label>Author</label>
      <input type="text" id="new-project-author-input" class="form-control" placeholder="e.g., A. C. Croft" value="${state.currentProject.author || ''}" />
    </div>
  `;

  renderModal('Manage Projects', listHtml, [
    {
      label: 'Create Project',
      primary: true,
      onClick: async () => {
        const titleInput = document.getElementById('new-project-title-input');
        const authorInput = document.getElementById('new-project-author-input');
        const title = titleInput.value.trim() || 'Untitled Book';
        const author = authorInput.value.trim() || 'Author';

        const newProj = await createProject({ title, author });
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

// 2. Folder Synchronisation Modal
async function openFolderSyncModal() {
  const isSupported = isFileSystemAccessSupported();
  const dirHandle = await getDirectoryHandle(state.currentProject.id);

  let bodyHtml = `
    <div style="font-size: 0.9rem; line-height: 1.6; color: var(--text-main);">
      <p>Local Folder Synchronisation writes your active project directly to a local directory as clean, human-readable Markdown (<code>.md</code>) files inside numbered folders.</p>
      <div style="margin: 14px 0; padding: 12px; background: var(--bg-secondary); border-radius: 6px; font-family: var(--font-mono); font-size: 0.8rem;">
        ${state.currentProject.title}/<br>
        ├── Manuscript/<br>
        │   ├── 01-chapter-one/<br>
        │   │   ├── 01-scene-one.md<br>
        │   │   └── 02-scene-two.md<br>
        └── Research/<br>
            └── 01-characters.md
      </div>
  `;

  if (!isSupported) {
    bodyHtml += `
      <div style="padding: 10px; background: var(--danger-light); color: var(--danger-color); border-radius: 6px; font-weight: 500;">
        ⚠️ The File System Access API is not supported in this browser. You can still use the <strong>Import</strong> and <strong>Export</strong> tools to back up and restore your files without limits.
      </div>
    `;
  } else if (dirHandle) {
    bodyHtml += `
      <div style="padding: 10px; background: var(--success-light); color: var(--success-color); border-radius: 6px; font-weight: 500; margin-bottom: 12px;">
        ✓ Linked to local folder: <strong>${dirHandle.name}</strong>
      </div>
      <p>Changes in your Binder are automatically written to disk. You can also trigger an immediate push or pull external edits below.</p>
    `;
  } else {
    bodyHtml += `
      <p>No local directory is currently linked. Choose a folder on your computer (such as a local Git repository) to enable automatic synchronisation.</p>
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
          if (confirm('Reload changes from disk? External files will be merged and updated in your Binder.')) {
            const res = await pullProjectFromDisk(state.currentProject);
            if (res.success) {
              await refreshBinderItems();
              alert('Successfully reloaded from disk.');
              closeModal();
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
            await pickAndLinkDirectory(state.currentProject.id);
            await pushProjectToDisk(state.currentProject);
            updateFolderSyncStatus();
            closeModal();
            alert('Folder successfully linked and initialised with manuscript files!');
          } catch (e) {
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

// 3. Importer Modal (.md, .txt, .scriv, .json)
function openImportModal() {
  const bodyHtml = `
    <div style="font-size: 0.9rem; line-height: 1.6;">
      <p>Import existing manuscripts or notes into <strong>${state.currentProject.title}</strong>.</p>
      
      <div style="margin: 16px 0;">
        <label style="font-weight: 600; display: block; margin-bottom: 6px;">1. Import Markdown (.md) or Plain Text (.txt)</label>
        <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 8px;">Single files are automatically split into Chapters and Scenes using headings (<code>#</code>, <code>##</code>) or scene separators.</p>
        <input type="file" id="import-file-md" accept=".md,.txt,.markdown" class="form-control" />
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 20px 0;">

      <div style="margin: 16px 0;">
        <label style="font-weight: 600; display: block; margin-bottom: 6px;">2. Import Scrivener Project (.scriv)</label>
        <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 8px;">Select your <code>.scriv</code> project directory. The binder tree and content files will be parsed into Markdown.</p>
        <input type="file" id="import-file-scriv" webkitdirectory directory multiple class="form-control" />
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 20px 0;">

      <div style="margin: 16px 0;">
        <label style="font-weight: 600; display: block; margin-bottom: 6px;">3. Restore from Backup (.json)</label>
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

  // 1. Markdown import listener
  const mdInput = document.getElementById('import-file-md');
  mdInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const text = await file.text();
    const tree = parseMarkdownToTree(text, file.name);
    await insertParsedTreeIntoProject(state.currentProject.id, 'manuscript', null, tree);
    await refreshBinderItems();
    closeModal();
    alert(`Successfully imported and split "${file.name}" into the Manuscript.`);
    triggerAutoGitSync();
  });

  // 2. Scrivener directory listener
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
        await insertParsedTreeIntoProject(state.currentProject.id, 'research', null, parsed.researchItems);
      }
      await refreshBinderItems();
      closeModal();
      alert(`Successfully imported Scrivener project "${parsed.title}".`);
      triggerAutoGitSync();
    } catch (err) {
      alert(`Scrivener import failed: ${err.message}`);
    }
  });

  // 3. JSON Backup restore listener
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
        <label>Select Items to Include in Compilation</label>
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

  renderModal('Compile Manuscript', bodyHtml, [
    {
      label: 'Compile & Export',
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
          alert('Please select at least one document or folder to compile.');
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

// 5. Typography & Interface Appearance Modal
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
    { key: 'serif', name: 'Book Serif', sample: 'Gg', font: FONT_MAP.editor.serif },
    { key: 'sans', name: 'Modern Sans', sample: 'Gg', font: FONT_MAP.editor.sans },
    { key: 'mono', name: 'Typewriter', sample: 'Gg', font: FONT_MAP.editor.mono },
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
        <p class="form-help" style="margin-bottom: 6px;">Controls menus, binder sidebar, toolbars, and buttons.</p>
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
        <p class="form-help" style="margin-bottom: 6px;">Controls editor and continuous scroll (Scrivenings) canvases.</p>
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

      <!-- Live Interactive Preview -->
      <div class="typography-preview-card">
        <div class="typography-preview-title">Live Preview</div>
        <div class="typography-preview-sample" id="modal-live-preview">
          The bells of St. Jude’s rang across London. Julian adjusted his woollen coat, gazing into the subterranean vaults with keen determination.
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
      preview.style.fontFamily = FONT_MAP.editor[state.typography.editorFont] || FONT_MAP.editor.serif;
      preview.style.fontSize = `${state.typography.editorFontSize}px`;
      preview.style.lineHeight = state.typography.editorLineHeight;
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

  updatePreview();
}

// 6. User Guide & Help Documentation Modal
function openHelpModal() {
  const bodyHtml = `
    <div style="font-size: 0.92rem; line-height: 1.6; color: var(--text-main);">
      <!-- Quick Overview -->
      <div style="padding: 12px 14px; background: var(--accent-light); border-radius: 8px; margin-bottom: 18px; border-left: 4px solid var(--accent-color);">
        <strong>Manuscript Studio</strong> is a fast, local-first writing environment built for long manuscripts, novels, and research. All projects are stored in your browser's IndexedDB database and can be synchronised directly to a local Git directory.
      </div>

      <!-- Section 1: The Binder -->
      <div style="margin-bottom: 18px;">
        <h4 style="font-size: 1.05rem; margin-bottom: 6px;">1. The Binder & Project Hierarchy</h4>
        <ul style="padding-left: 20px; margin-bottom: 8px;">
          <li><strong>Manuscript:</strong> Holds the parts, chapters, and scenes of your book. Only items in Manuscript are exported when compiling.</li>
          <li><strong>Research:</strong> Character sheets, world-building lore, timelines, and reference notes. Kept separate from your draft but easily viewable side-by-side.</li>
          <li><strong>Trash:</strong> Recoverable holding area for discarded scenes. Items can be restored at any time or emptied permanently.</li>
          <li><strong>Drag-and-Drop:</strong> Drag items up or down to reorder, or drop them directly into folders to nest them.</li>
          <li><strong>Inline Renaming:</strong> Double-click any title in the Binder (or click the ✏️ pencil icon) to rename.</li>
        </ul>
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 16px 0;">

      <!-- Section 2: Writing & Split-Screen -->
      <div style="margin-bottom: 18px;">
        <h4 style="font-size: 1.05rem; margin-bottom: 6px;">2. Writing, Scrivenings & Split Screen</h4>
        <ul style="padding-left: 20px; margin-bottom: 8px;">
          <li><strong>Distraction-Free Editor:</strong> Supports Bold, Italic, Headings (H1/H2/H3), Blockquotes, lists, and scene breaks (<code>***</code>). Content is saved automatically as clean Markdown.</li>
          <li><strong>Continuous Scroll (Scrivenings Mode):</strong> Click any Chapter folder or Part folder to view and edit all its child scenes stacked vertically in a single continuous canvas.</li>
          <li><strong>Split-Screen Workspace (<code>Ctrl+\\</code>):</strong> Click the <strong>◫ Split Screen</strong> button in the top bar to open two independent panes side-by-side (e.g. drafting on the left while reading research notes on the right).</li>
        </ul>
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 16px 0;">

      <!-- Section 3: Git Sync & Import/Export -->
      <div style="margin-bottom: 18px;">
        <h4 style="font-size: 1.05rem; margin-bottom: 6px;">3. Git-Friendly Folder Synchronisation & Importers</h4>
        <ul style="padding-left: 20px; margin-bottom: 8px;">
          <li><strong>Link Local Folder:</strong> Click <strong>Link Local Folder</strong> in the top bar to mirror your active project into clean numbered Markdown files on disk (e.g. <code>Manuscript/01-chapter-one/01-scene.md</code>) for clean Git diffs.</li>
          <li><strong>Pull from Disk:</strong> If you run <code>git pull</code> or edit files externally, use Pull from Disk to refresh your Binder.</li>
          <li><strong>File Importer:</strong> Import <code>.md</code> and <code>.txt</code> files with automatic heading splitting, or import entire Scrivener <code>.scriv</code> projects with XML manifest and RTF parsing.</li>
          <li><strong>Compile:</strong> Export your manuscript to <strong>Print / PDF</strong>, <strong>Markdown</strong>, <strong>HTML</strong>, or <strong>Plain Text</strong> with customisable typography and chapter page breaks.</li>
        </ul>
      </div>

      <hr style="border: 0; border-top: 1px solid var(--border-color); margin: 16px 0;">

      <!-- Section 4: Keyboard Shortcuts -->
      <div>
        <h4 style="font-size: 1.05rem; margin-bottom: 8px;">4. Keyboard Shortcuts</h4>
        <table style="width: 100%; border-collapse: collapse; font-size: 0.85rem;">
          <thead>
            <tr style="border-bottom: 1px solid var(--border-color); text-align: left;">
              <th style="padding: 6px 8px;">Action</th>
              <th style="padding: 6px 8px;">Shortcut</th>
            </tr>
          </thead>
          <tbody>
            <tr style="border-bottom: 1px solid var(--border-subtle);"><td style="padding: 6px 8px;">Add New Page</td><td style="padding: 6px 8px;"><code>Ctrl + N</code> (or <code>Cmd + N</code>)</td></tr>
            <tr style="border-bottom: 1px solid var(--border-subtle);"><td style="padding: 6px 8px;">Toggle Split-Screen</td><td style="padding: 6px 8px;"><code>Ctrl + \\</code> (or <code>Cmd + \\</code>)</td></tr>
            <tr style="border-bottom: 1px solid var(--border-subtle);"><td style="padding: 6px 8px;">Bold / Italic / Underline</td><td style="padding: 6px 8px;"><code>Ctrl + B</code> / <code>Ctrl + I</code> / <code>Ctrl + U</code></td></tr>
            <tr style="border-bottom: 1px solid var(--border-subtle);"><td style="padding: 6px 8px;">Headings (H1 / H2 / H3)</td><td style="padding: 6px 8px;"><code>Ctrl + 1</code> / <code>Ctrl + 2</code> / <code>Ctrl + 3</code></td></tr>
            <tr style="border-bottom: 1px solid var(--border-subtle);"><td style="padding: 6px 8px;">Increase / Decrease Font Size</td><td style="padding: 6px 8px;"><code>Ctrl + =</code> / <code>Ctrl + -</code></td></tr>
            <tr style="border-bottom: 1px solid var(--border-subtle);"><td style="padding: 6px 8px;">Force Immediate Save</td><td style="padding: 6px 8px;"><code>Ctrl + S</code></td></tr>
            <tr><td style="padding: 6px 8px;">Open User Guide / Help</td><td style="padding: 6px 8px;"><code>F1</code></td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  renderModal('Studio User Guide & Reference Manual', bodyHtml, [
    {
      label: 'Add Guide to Research Notes',
      primary: false,
      onClick: async () => {
        // Create a research note with the guide content
        const guideDoc = await createItem({
          projectId: state.currentProject.id,
          parentId: null,
          rootType: 'research',
          type: 'document',
          title: 'Manuscript Studio Manual',
          content: `# Manuscript Studio User Guide\n\n- **Binder:** Reorder scenes and folders by dragging.\n- **Scrivenings Mode:** Click any folder to read all scenes stacked vertically.\n- **Split Screen:** Press Ctrl+\\ to view research notes side-by-side with your active scene.\n- **Git Sync:** Link a local directory to export clean numbered Markdown files for Git.\n- **Compilation:** Click Compile in the top bar to export to PDF, HTML, Markdown, or Plain Text.`
        });
        await refreshBinderItems();
        selectItem(guideDoc.id, state.activePaneTarget);
        closeModal();
        alert('User guide added to your Research folder for quick side-by-side reference!');
      }
    },
    {
      label: 'Close',
      primary: true,
      onClick: closeModal
    }
  ]);
}
