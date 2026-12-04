/**
 * typography.js - Interface & Manuscript Typography settings, CSS variable application,
 * and the "Aa Fonts & Appearance" modal controller.
 */

export const FONT_MAP = {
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

export const typographyDefaults = {
  uiFont: 'system',
  uiFontSize: 15,
  editorFont: 'mono',
  editorFontSize: 18,
  editorLineHeight: 1.8
};

export function getStoredTypography() {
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

export function applyTypographyToDocument(state, settings = {}) {
  state.typography = { ...(state.typography || typographyDefaults), ...settings };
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

export function openTypographyModal({
  state,
  renderModal,
  closeModal,
  applyTypography,
  updateProject,
  applyProjectSettings,
  triggerAutoGitSync
}) {
  const reopen = () =>
    openTypographyModal({
      state,
      renderModal,
      closeModal,
      applyTypography,
      updateProject,
      applyProjectSettings,
      triggerAutoGitSync
    });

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
        reopen();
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

  document.querySelectorAll('[data-ui-font]').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('[data-ui-font]').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      applyTypography({ uiFont: chip.getAttribute('data-ui-font') });
    });
  });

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

  document.querySelectorAll('[data-editor-font]').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('[data-editor-font]').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      applyTypography({ editorFont: chip.getAttribute('data-editor-font') });
      updatePreview();
    });
  });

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

  document.querySelectorAll('[data-line-height]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-line-height]').forEach(b => b.classList.remove('primary'));
      btn.classList.add('primary');
      applyTypography({ editorLineHeight: parseFloat(btn.getAttribute('data-line-height')) });
      updatePreview();
    });
  });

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
