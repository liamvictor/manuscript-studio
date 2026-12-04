/**
 * find-replace.js - In-page and Project-Wide Find & Replace engine + UI controller
 * Supports literal search, case sensitivity, whole-word matching, and regular expressions
 * across both WYSIWYG (contenteditable) and Raw Markdown (textarea) modes.
 */

// -------------------------------------------------------------
// Pure Search & Replace Engine (Exported for Unit Testing)
// -------------------------------------------------------------

export function escapeRegexChars(str = '') {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Compile a search query into a global RegExp safely.
 * Returns { regex: RegExp | null, error: string | null }.
 */
export function buildSearchRegex(
  query = '',
  { caseSensitive = false, wholeWord = false, useRegex = false } = {}
) {
  if (!query) {
    return { regex: null, error: null };
  }

  let pattern = useRegex ? String(query) : escapeRegexChars(String(query));
  if (wholeWord) {
    pattern = `\\b(?:${pattern})\\b`;
  }

  const flags = caseSensitive ? 'g' : 'gi';
  try {
    const regex = new RegExp(pattern, flags);
    return { regex, error: null };
  } catch (err) {
    return { regex: null, error: err?.message || 'Invalid regular expression.' };
  }
}

/**
 * Build a readable context snippet around a match index.
 */
function buildSnippet(text, matchIndex, matchLength, contextRadius = 42) {
  const start = Math.max(0, matchIndex - contextRadius);
  const end = Math.min(text.length, matchIndex + matchLength + contextRadius);
  const rawSlice = text.slice(start, end).replace(/\r?\n/g, ' ');
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  const snippet = `${prefix}${rawSlice}${suffix}`;
  const snippetMatchStart = prefix.length + (matchIndex - start);
  const snippetMatchEnd = snippetMatchStart + matchLength;
  return { snippet, snippetMatchStart, snippetMatchEnd };
}

/**
 * Find all occurrences of query in a text string.
 * Guards against zero-length regex matches to avoid infinite loops.
 */
export function findMatchesInText(text = '', query = '', options = {}) {
  const src = String(text || '');
  const { regex, error } = buildSearchRegex(query, options);
  if (error || !regex) {
    return { matches: [], error };
  }

  const matches = [];
  let match;
  const MAX_MATCHES = 5000;

  while ((match = regex.exec(src)) !== null && matches.length < MAX_MATCHES) {
    const matchText = match[0];
    const matchIndex = match.index;

    if (matchText.length === 0) {
      regex.lastIndex += 1;
      if (regex.lastIndex > src.length) break;
      continue;
    }

    // Compute 1-based line number
    let lineNumber = 1;
    for (let i = 0; i < matchIndex; i++) {
      if (src.charCodeAt(i) === 10) lineNumber++;
    }

    const { snippet, snippetMatchStart, snippetMatchEnd } = buildSnippet(
      src,
      matchIndex,
      matchText.length
    );

    matches.push({
      index: matchIndex,
      length: matchText.length,
      match: matchText,
      lineNumber,
      snippet,
      snippetMatchStart,
      snippetMatchEnd
    });
  }

  return { matches, error: null };
}

/**
 * Replace all matches in a text string.
 * When useRegex is false, replacement is inserted literally (so "$1" or "$&" stays verbatim).
 */
export function replaceAllInText(text = '', query = '', replacement = '', options = {}) {
  const src = String(text || '');
  const rep = String(replacement ?? '');
  const { regex, error } = buildSearchRegex(query, options);
  if (error || !regex) {
    return { text: src, count: 0, error };
  }

  let count = 0;
  const updated = src.replace(regex, (...args) => {
    const matched = args[0];
    if (!matched) return matched;
    count++;
    if (!options.useRegex) {
      return rep;
    }
    // Let JS regex replacement semantics work for regex mode
    return matched.replace(new RegExp(regex.source, options.caseSensitive ? '' : 'i'), rep);
  });

  return { text: updated, count, error: null };
}

/**
 * Replace one exact span by offset and length.
 */
export function replaceMatchAtIndex(text = '', index = 0, length = 0, replacement = '') {
  const src = String(text || '');
  const safeStart = Math.max(0, Math.min(index, src.length));
  const safeEnd = Math.max(safeStart, Math.min(safeStart + length, src.length));
  return src.slice(0, safeStart) + String(replacement ?? '') + src.slice(safeEnd);
}

/**
 * Build human-readable folder path for an item (e.g. "Manuscript / Chapter 1").
 */
function buildItemPathLabel(item, itemMap) {
  const segments = [];
  let cursor = item.parent_id ? itemMap.get(item.parent_id) : null;
  let guard = 0;
  while (cursor && guard < 20) {
    segments.unshift(cursor.title);
    cursor = cursor.parent_id ? itemMap.get(cursor.parent_id) : null;
    guard++;
  }
  const rootLabel = item.root_type === 'reference' ? 'Reference' : 'Manuscript';
  return [rootLabel, ...segments].join(' / ');
}

/**
 * Search across project documents (Manuscript and/or Reference; excludes Rubbish).
 */
export function searchProjectItems(
  items = [],
  query = '',
  {
    caseSensitive = false,
    wholeWord = false,
    useRegex = false,
    includeManuscript = true,
    includeReference = true
  } = {}
) {
  if (!query) {
    return { results: [], totalMatches: 0, matchedDocuments: 0, error: null };
  }

  const { error } = buildSearchRegex(query, { caseSensitive, wholeWord, useRegex });
  if (error) {
    return { results: [], totalMatches: 0, matchedDocuments: 0, error };
  }

  const itemMap = new Map(items.map(i => [i.id, i]));
  const allowedRoots = new Set();
  if (includeManuscript) allowedRoots.add('manuscript');
  if (includeReference) allowedRoots.add('reference');

  // Traverse in deterministic Navigator order so results mirror reading order
  const orderedDocs = [];
  const walkRoot = (rootType) => {
    const branch = items.filter(i => i.root_type === rootType);
    const recurse = (parentId) => {
      const children = branch
        .filter(i => i.parent_id === parentId)
        .sort((a, b) => a.sort_order - b.sort_order);
      for (const child of children) {
        if (child.type === 'document') {
          orderedDocs.push(child);
        } else if (child.type === 'folder') {
          recurse(child.id);
        }
      }
    };
    recurse(null);
  };

  if (allowedRoots.has('manuscript')) walkRoot('manuscript');
  if (allowedRoots.has('reference')) walkRoot('reference');

  const results = [];
  let totalMatches = 0;

  for (const doc of orderedDocs) {
    const { matches } = findMatchesInText(doc.content || '', query, {
      caseSensitive,
      wholeWord,
      useRegex
    });
    if (matches.length > 0) {
      totalMatches += matches.length;
      results.push({
        itemId: doc.id,
        title: doc.title,
        rootType: doc.root_type,
        pathLabel: buildItemPathLabel(doc, itemMap),
        matches
      });
    }
  }

  return {
    results,
    totalMatches,
    matchedDocuments: results.length,
    error: null
  };
}

// -------------------------------------------------------------
// DOM Helpers for In-Page WYSIWYG & Raw Markdown Search
// -------------------------------------------------------------

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Collect editable text nodes inside an editor container (skipping Continuous View header UI chrome)
 */
function collectEditableTextNodes(containerEl) {
  const nodes = [];
  const walker = document.createTreeWalker(containerEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest('.continuous-folder-header, .continuous-scene-divider, .guide-pane-banner, .guide-section-nav')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    }
  });

  let current;
  while ((current = walker.nextNode())) {
    nodes.push(current);
  }
  return nodes;
}

/**
 * Map regex matches across text nodes inside a contenteditable element
 */
function findDomMatches(containerEl, query, options) {
  const { regex, error } = buildSearchRegex(query, options);
  if (error || !regex) return { matches: [], error };

  const textNodes = collectEditableTextNodes(containerEl);
  const matches = [];
  const MAX_MATCHES = 2000;

  for (const node of textNodes) {
    const text = node.nodeValue || '';
    regex.lastIndex = 0;
    let m;
    while ((m = regex.exec(text)) !== null && matches.length < MAX_MATCHES) {
      if (!m[0]) {
        regex.lastIndex += 1;
        if (regex.lastIndex > text.length) break;
        continue;
      }
      matches.push({
        node,
        start: m.index,
        end: m.index + m[0].length,
        match: m[0]
      });
    }
  }

  return { matches, error: null };
}

function selectDomMatch(domMatch) {
  if (!domMatch || !domMatch.node || !domMatch.node.isConnected) return false;
  const range = document.createRange();
  range.setStart(domMatch.node, domMatch.start);
  range.setEnd(domMatch.node, domMatch.end);

  const sel = window.getSelection();
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(range);
  }

  const parentEl = domMatch.node.parentElement;
  if (parentEl && typeof parentEl.scrollIntoView === 'function') {
    parentEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  return true;
}

// -------------------------------------------------------------
// In-Page Find & Replace Bar Controller
// -------------------------------------------------------------

export class FindReplaceController {
  constructor({
    barEl,
    getActiveEditor,
    onOpenProjectFind
  }) {
    this.barEl = barEl;
    this.getActiveEditor = getActiveEditor;
    this.onOpenProjectFind = onOpenProjectFind;

    this.isOpen = false;
    this.showReplace = false;
    this.query = '';
    this.replacement = '';
    this.options = {
      caseSensitive: false,
      wholeWord: false,
      useRegex: false
    };
    this.matches = [];
    this.currentIndex = -1;

    this.bindEvents();
  }

  bindEvents() {
    if (!this.barEl) return;

    this.findInput = this.barEl.querySelector('#find-input');
    this.replaceInput = this.barEl.querySelector('#replace-input');
    this.replaceRow = this.barEl.querySelector('#find-replace-row');
    this.countEl = this.barEl.querySelector('#find-match-count');
    this.errorEl = this.barEl.querySelector('#find-error-msg');
    this.btnCase = this.barEl.querySelector('#find-opt-case');
    this.btnWord = this.barEl.querySelector('#find-opt-word');
    this.btnRegex = this.barEl.querySelector('#find-opt-regex');
    this.btnToggleReplace = this.barEl.querySelector('#btn-toggle-replace-row');

    if (this.findInput) {
      this.findInput.addEventListener('input', () => {
        this.query = this.findInput.value;
        this.refreshMatches({ selectFirst: true });
      });
      this.findInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (e.shiftKey) this.step(-1);
          else this.step(1);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.close();
        }
      });
    }

    if (this.replaceInput) {
      this.replaceInput.addEventListener('input', () => {
        this.replacement = this.replaceInput.value;
      });
      this.replaceInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.replaceCurrent();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.close();
        }
      });
    }

    const toggleOption = (btn, key) => {
      if (!btn) return;
      btn.addEventListener('click', () => {
        this.options[key] = !this.options[key];
        btn.classList.toggle('active', this.options[key]);
        btn.setAttribute('aria-pressed', this.options[key] ? 'true' : 'false');
        this.refreshMatches({ selectFirst: true });
      });
    };

    toggleOption(this.btnCase, 'caseSensitive');
    toggleOption(this.btnWord, 'wholeWord');
    toggleOption(this.btnRegex, 'useRegex');

    this.barEl.querySelector('#find-prev-btn')?.addEventListener('click', () => this.step(-1));
    this.barEl.querySelector('#find-next-btn')?.addEventListener('click', () => this.step(1));
    this.barEl.querySelector('#find-replace-one-btn')?.addEventListener('click', () => this.replaceCurrent());
    this.barEl.querySelector('#find-replace-all-btn')?.addEventListener('click', () => this.replaceAllInActive());
    this.barEl.querySelector('#find-close-btn')?.addEventListener('click', () => this.close());
    this.barEl.querySelector('#find-project-wide-btn')?.addEventListener('click', () => {
      if (this.onOpenProjectFind) {
        this.onOpenProjectFind({
          query: this.query,
          replacement: this.replacement,
          options: { ...this.options }
        });
      }
    });

    if (this.btnToggleReplace) {
      this.btnToggleReplace.addEventListener('click', () => {
        this.setReplaceVisible(!this.showReplace);
      });
    }
  }

  setReplaceVisible(visible) {
    this.showReplace = Boolean(visible);
    if (this.replaceRow) {
      this.replaceRow.style.display = this.showReplace ? 'flex' : 'none';
    }
    if (this.btnToggleReplace) {
      this.btnToggleReplace.classList.toggle('active', this.showReplace);
      this.btnToggleReplace.textContent = this.showReplace ? '▾' : '▸';
    }
  }

  open({ withReplace = false, initialQuery = null } = {}) {
    if (!this.barEl) return;
    this.isOpen = true;
    this.barEl.style.display = 'flex';
    this.setReplaceVisible(withReplace);

    // Pre-populate with currently selected text if caller didn't pass an explicit query
    let seed = initialQuery;
    if (seed === null) {
      const editor = this.getActiveEditor();
      if (editor && editor.mode === 'markdown') {
        const ta = editor.getActiveTextarea();
        if (ta && ta.selectionEnd > ta.selectionStart) {
          const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
          if (sel && !sel.includes('\n') && sel.length <= 120) seed = sel;
        }
      } else {
        const selText = (window.getSelection()?.toString() || '').trim();
        if (selText && !selText.includes('\n') && selText.length <= 120) seed = selText;
      }
    }

    if (seed !== null && this.findInput) {
      this.query = seed;
      this.findInput.value = seed;
    }

    if (this.findInput) {
      this.findInput.focus();
      this.findInput.select();
    }

    this.refreshMatches({ selectFirst: Boolean(this.query) });
  }

  close() {
    if (!this.barEl) return;
    this.isOpen = false;
    this.barEl.style.display = 'none';
    this.matches = [];
    this.currentIndex = -1;
    if (this.errorEl) this.errorEl.textContent = '';
  }

  updateCounterUi(error = null) {
    if (this.errorEl) {
      this.errorEl.textContent = error || '';
      this.errorEl.style.display = error ? 'inline' : 'none';
    }
    if (!this.countEl) return;
    if (!this.query) {
      this.countEl.textContent = '0 matches';
      return;
    }
    if (this.matches.length === 0) {
      this.countEl.textContent = 'No matches';
      return;
    }
    const displayIdx = this.currentIndex >= 0 ? this.currentIndex + 1 : 0;
    this.countEl.textContent = `${displayIdx} of ${this.matches.length}`;
  }

  refreshMatches({ selectFirst = false, targetIndex = null } = {}) {
    const editor = this.getActiveEditor();
    if (!editor || !this.query) {
      this.matches = [];
      this.currentIndex = -1;
      this.updateCounterUi(null);
      return;
    }

    if (editor.mode === 'markdown') {
      const textareas = Array.from(editor.containerEl.querySelectorAll('textarea.raw-markdown-textarea'));
      const combinedMatches = [];
      let regexErr = null;
      for (const ta of textareas) {
        const res = findMatchesInText(ta.value || '', this.query, this.options);
        if (res.error) {
          regexErr = res.error;
          break;
        }
        for (const m of res.matches) {
          combinedMatches.push({ kind: 'textarea', textarea: ta, ...m });
        }
      }
      this.matches = combinedMatches;
      if (regexErr) {
        this.currentIndex = -1;
        this.updateCounterUi(regexErr);
        return;
      }
    } else {
      const res = findDomMatches(editor.containerEl, this.query, this.options);
      if (res.error) {
        this.matches = [];
        this.currentIndex = -1;
        this.updateCounterUi(res.error);
        return;
      }
      this.matches = res.matches.map(m => ({ kind: 'dom', ...m }));
    }

    if (this.matches.length === 0) {
      this.currentIndex = -1;
      this.updateCounterUi(null);
      return;
    }

    if (typeof targetIndex === 'number') {
      this.currentIndex = Math.max(0, Math.min(targetIndex, this.matches.length - 1));
      this.highlightCurrent();
    } else if (selectFirst) {
      this.currentIndex = 0;
      this.highlightCurrent();
    } else if (this.currentIndex >= this.matches.length) {
      this.currentIndex = 0;
    }

    this.updateCounterUi(null);
  }

  step(delta) {
    if (!this.query) return;
    if (this.matches.length === 0) {
      this.refreshMatches({ selectFirst: true });
      return;
    }
    this.currentIndex = (this.currentIndex + delta + this.matches.length) % this.matches.length;
    this.highlightCurrent();
    this.updateCounterUi(null);
  }

  highlightCurrent() {
    if (this.currentIndex < 0 || this.currentIndex >= this.matches.length) return;
    const item = this.matches[this.currentIndex];
    if (item.kind === 'textarea') {
      const ta = item.textarea;
      if (ta && ta.isConnected) {
        ta.focus();
        ta.setSelectionRange(item.index, item.index + item.length);
        // Estimate line position to scroll smoothly inside the scroll container
        const linesBefore = (ta.value.slice(0, item.index).match(/\n/g) || []).length;
        const scroller = ta.closest('.editor-scroll-container');
        if (scroller) {
          const lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 28;
          const targetY = Math.max(0, ta.offsetTop + linesBefore * lineHeight - scroller.clientHeight * 0.4);
          scroller.scrollTo({ top: targetY, behavior: 'smooth' });
        }
      }
    } else if (item.kind === 'dom') {
      selectDomMatch(item);
    }
  }

  replaceCurrent() {
    const editor = this.getActiveEditor();
    if (!editor || editor.isReadOnly || !this.query) return;
    if (this.matches.length === 0 || this.currentIndex < 0) {
      this.refreshMatches({ selectFirst: true });
      return;
    }

    const activeMatch = this.matches[this.currentIndex];
    const nextTargetIdx = this.currentIndex;

    if (activeMatch.kind === 'textarea') {
      const ta = activeMatch.textarea;
      if (!ta || !ta.isConnected) return;
      let rep = this.replacement;
      if (this.options.useRegex) {
        const { regex } = buildSearchRegex(this.query, this.options);
        if (regex) {
          rep = activeMatch.match.replace(new RegExp(regex.source, this.options.caseSensitive ? '' : 'i'), this.replacement);
        }
      }
      ta.value = replaceMatchAtIndex(ta.value, activeMatch.index, activeMatch.length, rep);
      editor.autoResizeTextarea(ta);
      editor.handleInput();
    } else if (activeMatch.kind === 'dom') {
      if (!activeMatch.node || !activeMatch.node.isConnected) return;
      let rep = this.replacement;
      if (this.options.useRegex) {
        const { regex } = buildSearchRegex(this.query, this.options);
        if (regex) {
          rep = activeMatch.match.replace(new RegExp(regex.source, this.options.caseSensitive ? '' : 'i'), this.replacement);
        }
      }
      const val = activeMatch.node.nodeValue || '';
      activeMatch.node.nodeValue = replaceMatchAtIndex(val, activeMatch.start, activeMatch.end - activeMatch.start, rep);
      editor.handleInput();
    }

    this.refreshMatches({ targetIndex: nextTargetIdx });
  }

  replaceAllInActive() {
    const editor = this.getActiveEditor();
    if (!editor || editor.isReadOnly || !this.query) return;

    let totalReplaced = 0;

    if (editor.mode === 'markdown') {
      const textareas = Array.from(editor.containerEl.querySelectorAll('textarea.raw-markdown-textarea'));
      for (const ta of textareas) {
        const res = replaceAllInText(ta.value || '', this.query, this.replacement, this.options);
        if (res.error) {
          this.updateCounterUi(res.error);
          return;
        }
        if (res.count > 0) {
          ta.value = res.text;
          editor.autoResizeTextarea(ta);
          totalReplaced += res.count;
        }
      }
    } else {
      const res = findDomMatches(editor.containerEl, this.query, this.options);
      if (res.error) {
        this.updateCounterUi(res.error);
        return;
      }
      // Replace in reverse order so earlier node offsets stay valid
      const { regex } = buildSearchRegex(this.query, this.options);
      const singleRegex = regex ? new RegExp(regex.source, this.options.caseSensitive ? '' : 'i') : null;
      for (let i = res.matches.length - 1; i >= 0; i--) {
        const m = res.matches[i];
        if (!m.node || !m.node.isConnected) continue;
        const rep = this.options.useRegex && singleRegex
          ? m.match.replace(singleRegex, this.replacement)
          : this.replacement;
        const val = m.node.nodeValue || '';
        m.node.nodeValue = replaceMatchAtIndex(val, m.start, m.end - m.start, rep);
        totalReplaced++;
      }
    }

    if (totalReplaced > 0) {
      editor.handleInput();
    }
    this.refreshMatches({ selectFirst: false });
    if (this.countEl) {
      this.countEl.textContent = totalReplaced > 0
        ? `Replaced ${totalReplaced}`
        : 'No matches';
    }
  }
}

/**
 * Format a context snippet with safe highlighted <mark> around the match span
 */
export function renderHighlightedSnippetHtml(matchObj) {
  const { snippet, snippetMatchStart, snippetMatchEnd } = matchObj;
  const before = escapeHtml(snippet.slice(0, snippetMatchStart));
  const hit = escapeHtml(snippet.slice(snippetMatchStart, snippetMatchEnd));
  const after = escapeHtml(snippet.slice(snippetMatchEnd));
  return `${before}<mark class="find-snippet-hit">${hit}</mark>${after}`;
}
