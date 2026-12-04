/**
 * guides.js - Built-In Sectioned Studio Guides Controller
 * Loads bundled Markdown guides, renders the read-only Navigator tree,
 * and displays formatted guide sections in either pane without touching book data.
 */

import { renderDocMarkdown, splitMarkdownIntoGuideSections } from './editor.js';

export const STUDIO_GUIDES = [
  { key: 'user-guide.md', icon: '📘', label: 'Complete User Guide', file: 'user-guide.md' },
  { key: 'github-sync-guide.md', icon: '☁️', label: 'GitHub Sync Guide', file: 'github-sync-guide.md' },
  { key: 'sync-architecture.md', icon: '🏗️', label: 'Sync Architecture', file: 'sync-architecture.md' }
];

function escapeHtml(s = '') {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createGuidesController({
  state,
  getEditors,
  getInspectorCtrl,
  ensureSplitScreenVisible,
  collectDescendantDocuments,
  selectItem,
  renderNavigatorTree,
  isMobileViewport,
  closeMobileDrawers
}) {
  let studioGuidesLoadPromise = null;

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

    const isGuidePrimary = (id) => state.selectedItemId === id;
    const isGuideSecondary = (id) => state.splitActive && state.secondaryItemId === id;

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
      row.className = `navigator-item-row ${isGuidePrimary(guide.id) ? 'selected' : ''} ${isGuideSecondary(guide.id) ? 'selected-secondary' : ''}`.trim();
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

      row.addEventListener('click', (e) => {
        state.expandedGuideKeys.add(guide.docKey);
        selectGuide(guide.docKey, null, e.altKey ? 'secondary' : state.activePaneTarget);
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
          secRow.className = `navigator-item-row ${isGuidePrimary(sec.id) ? 'selected' : ''} ${isGuideSecondary(sec.id) ? 'selected-secondary' : ''}`.trim();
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

          secRow.addEventListener('click', (e) => {
            selectGuide(guide.docKey, sec.index, e.altKey ? 'secondary' : state.activePaneTarget);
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

    const { primaryEditor, secondaryEditor } = getEditors();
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
          <h1>${escapeHtml(guide.label)}</h1>
          <div style="padding: 12px 14px; border-radius: 6px; border: 1px solid var(--border-color); background: var(--bg-secondary);">
            <p><strong>Could not load <code>${escapeHtml(guide.file)}</code> automatically.</strong></p>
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
              ? `<button type="button" class="guide-section-nav-btn" data-guide-nav="${prevSec.index}">← <span>${escapeHtml(prevSec.title)}</span></button>`
              : '<span></span>'}
            ${nextSec
              ? `<button type="button" class="guide-section-nav-btn" data-guide-nav="${nextSec.index}"><span>${escapeHtml(nextSec.title)}</span> →</button>`
              : '<span></span>'}
          </div>
        `;
      }

      bodyHtml = `
        <div class="guide-pane-banner">
          <div class="guide-pane-banner-meta">
            <span class="guide-readonly-pill">${escapeHtml(guide.label)}</span>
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
        const fallbackDoc =
          (state.lastDocumentItemId && state.allItems.find(i => i.id === state.lastDocumentItemId)) ||
          collectDescendantDocuments(null, 'manuscript')[0] ||
          state.allItems.find(i => i.type === 'document');
        if (fallbackDoc) {
          await selectItem(fallbackDoc.id, 'primary');
        }
      });
    }

    const inspectorCtrl = getInspectorCtrl();
    if (inspectorCtrl && (targetPane === 'primary' || targetPane === state.activePaneTarget)) {
      inspectorCtrl.setActiveItem(null, { guideTitle: section ? section.title : guide.label });
    }

    if (isMobileViewport()) {
      closeMobileDrawers();
    }

    renderNavigatorTree();
  }

  async function openGuideInWorkspace(docKey = 'user-guide.md', sectionIndex = 0) {
    state.guidesHidden = false;
    localStorage.setItem('manuscript_guides_hidden', 'false');

    const guidesList = document.getElementById('tree-guides');
    const guidesChevron = document.getElementById('chevron-guides');
    if (guidesList) guidesList.style.display = 'block';
    if (guidesChevron) guidesChevron.classList.add('expanded');

    state.expandedGuideKeys.add(docKey);
    await loadStudioGuides();

    const targetPane = window.innerWidth > 900 ? 'secondary' : 'primary';
    await selectGuide(docKey, sectionIndex, targetPane);
  }

  return {
    loadStudioGuides,
    renderGuidesTree,
    selectGuide,
    openGuideInWorkspace
  };
}
