/**
 * editor.js - Distraction-free WYSIWYG editor and Scrivenings continuous scroll engine
 * Converts cleanly between contenteditable DOM and standard human-readable Markdown.
 */

// -------------------------------------------------------------
// Markdown <-> HTML Converters
// -------------------------------------------------------------

export function markdownToHtml(md = '') {
  if (!md) return '<p><br></p>';

  const lines = md.split(/\r?\n/);
  const htmlParts = [];
  let inList = false;
  let listType = null;
  let inQuote = false;
  let quoteBuffer = [];

  const flushQuote = () => {
    if (inQuote) {
      htmlParts.push(`<blockquote><p>${quoteBuffer.join('<br>')}</p></blockquote>`);
      quoteBuffer = [];
      inQuote = false;
    }
  };

  const flushList = () => {
    if (inList) {
      htmlParts.push(`</${listType}>`);
      inList = false;
      listType = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    // Scene Divider / Horizontal Rule
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(line)) {
      flushQuote();
      flushList();
      htmlParts.push('<hr>');
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (hMatch) {
      flushQuote();
      flushList();
      const level = Math.min(hMatch[1].length, 3); // cap at h3 for simplicity
      htmlParts.push(`<h${level}>${formatInline(hMatch[2])}</h${level}>`);
      continue;
    }

    // Blockquote
    if (line.startsWith('>')) {
      flushList();
      inQuote = true;
      const quoteText = line.replace(/^>\s?/, '');
      quoteBuffer.push(formatInline(quoteText));
      continue;
    } else {
      flushQuote();
    }

    // Bullet List
    const ulMatch = line.match(/^[-*+]\s+(.*)$/);
    if (ulMatch) {
      if (!inList || listType !== 'ul') {
        flushList();
        htmlParts.push('<ul>');
        inList = true;
        listType = 'ul';
      }
      htmlParts.push(`<li>${formatInline(ulMatch[1])}</li>`);
      continue;
    }

    // Numbered List
    const olMatch = line.match(/^\d+\.\s+(.*)$/);
    if (olMatch) {
      if (!inList || listType !== 'ol') {
        flushList();
        htmlParts.push('<ol>');
        inList = true;
        listType = 'ol';
      }
      htmlParts.push(`<li>${formatInline(olMatch[1])}</li>`);
      continue;
    }

    // Not in a list
    flushList();

    // Empty line
    if (!line) {
      // Empty paragraph for spacing
      htmlParts.push('<p><br></p>');
      continue;
    }

    // Regular paragraph
    htmlParts.push(`<p>${formatInline(rawLine)}</p>`);
  }

  flushQuote();
  flushList();

  const finalHtml = htmlParts.join('\n');
  return finalHtml || '<p><br></p>';
}

function formatInline(text = '') {
  let res = escapeHtml(text);

  // Bold (** or __)
  res = res.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  res = res.replace(/__(.*?)__/g, '<strong>$1</strong>');

  // Italic (* or _)
  res = res.replace(/(^|[^*])\*(?!\*)(.*?)\*(?!\*)/g, '$1<em>$2</em>');
  res = res.replace(/(^|[^_])_(?!_)(.*?)_(?!_)/g, '$1<em>$2</em>');

  // Strikethrough (~~)
  res = res.replace(/~~(.*?)~~/g, '<del>$1</del>');

  // Inline code (`...`)
  res = res.replace(/`([^`]+)`/g, '<code>$1</code>');

  return res;
}

function escapeHtml(str = '') {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function htmlToMarkdown(htmlOrNode) {
  let container;
  if (typeof htmlOrNode === 'string') {
    container = document.createElement('div');
    container.innerHTML = htmlOrNode;
  } else {
    container = htmlOrNode;
  }

  const parts = [];

  function processNode(node) {
    if (!node) return '';

    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return '';
    }

    const tag = node.tagName.toLowerCase();

    if (tag === 'br') {
      return '\n';
    }

    if (tag === 'hr') {
      return '\n\n***\n\n';
    }

    const inner = Array.from(node.childNodes).map(processNode).join('');

    switch (tag) {
      case 'h1':
        return `\n\n# ${inner.trim()}\n\n`;
      case 'h2':
        return `\n\n## ${inner.trim()}\n\n`;
      case 'h3':
        return `\n\n### ${inner.trim()}\n\n`;
      case 'h4':
      case 'h5':
      case 'h6':
        return `\n\n### ${inner.trim()}\n\n`;
      case 'p':
        const trimmed = inner.replace(/^\n+|\n+$/g, '');
        return trimmed ? `\n\n${trimmed}\n\n` : '\n\n';
      case 'strong':
      case 'b':
        return inner ? `**${inner}**` : '';
      case 'em':
      case 'i':
        return inner ? `*${inner}*` : '';
      case 'del':
      case 's':
        return inner ? `~~${inner}~~` : '';
      case 'code':
        return inner ? `\`${inner}\`` : '';
      case 'blockquote':
        const qLines = inner.trim().split('\n').filter(Boolean);
        return '\n\n' + qLines.map(l => `> ${l.trim()}`).join('\n') + '\n\n';
      case 'ul':
        return '\n\n' + Array.from(node.children).map(li => `- ${processNode(li).trim()}`).join('\n') + '\n\n';
      case 'ol':
        return '\n\n' + Array.from(node.children).map((li, idx) => `${idx + 1}. ${processNode(li).trim()}`).join('\n') + '\n\n';
      case 'li':
        return inner;
      case 'div':
        return `\n${inner}\n`;
      default:
        return inner;
    }
  }

  const rawMd = Array.from(container.childNodes).map(processNode).join('');

  // Normalize excessive empty lines
  return rawMd
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// -------------------------------------------------------------
// Statistics & Word Counts
// -------------------------------------------------------------

export function calculateWordCount(textOrHtml = '') {
  if (!textOrHtml) return 0;
  // Strip HTML tags if present
  const plainText = textOrHtml.replace(/<[^>]+>/g, ' ');
  // Strip markdown symbols
  const clean = plainText
    .replace(/[*#_~`>+\-]/g, ' ')
    .trim();

  if (!clean) return 0;
  const words = clean.split(/\s+/).filter(w => w.length > 0);
  return words.length;
}

export function calculateStats(textOrHtml = '') {
  const words = calculateWordCount(textOrHtml);
  const plainText = (textOrHtml || '').replace(/<[^>]+>/g, '');
  const characters = plainText.length;
  // Average reading speed: 225 words per minute
  const readingTimeMinutes = Math.ceil(words / 225);

  return {
    words,
    characters,
    readingTimeMinutes
  };
}

// -------------------------------------------------------------
// WYSIWYG Editor Instance Manager
// -------------------------------------------------------------

export class EditorInstance {
  constructor({
    containerEl,
    toolbarEl,
    onSave,
    onStatsChange,
    debounceMs = 600
  }) {
    this.containerEl = containerEl;
    this.toolbarEl = toolbarEl;
    this.onSave = onSave;
    this.onStatsChange = onStatsChange;
    this.debounceMs = debounceMs;

    this.activeItem = null;
    this.saveTimeout = null;
    this.isScrivenings = false;
    this.scriveningsDocs = [];

    this.setupListeners();
  }

  setupListeners() {
    this.containerEl.addEventListener('input', () => {
      this.handleInput();
    });

    this.containerEl.addEventListener('keydown', (e) => {
      this.handleKeyDown(e);
    });

    if (this.toolbarEl) {
      this.toolbarEl.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-cmd]');
        if (!btn) return;
        e.preventDefault();
        const cmd = btn.getAttribute('data-cmd');
        const val = btn.getAttribute('data-val') || null;
        this.executeCommand(cmd, val);
      });
    }
  }

  executeCommand(cmd, value = null) {
    this.containerEl.focus();

    if (cmd === 'heading') {
      document.execCommand('formatBlock', false, `<h${value}>`);
    } else if (cmd === 'paragraph') {
      document.execCommand('formatBlock', false, '<p>');
    } else if (cmd === 'scene-divider') {
      document.execCommand('insertHorizontalRule', false, null);
    } else if (cmd === 'blockquote') {
      document.execCommand('formatBlock', false, '<blockquote>');
    } else {
      document.execCommand(cmd, false, value);
    }

    this.handleInput();
  }

  handleKeyDown(e) {
    const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
    const modifier = isMac ? e.metaKey : e.ctrlKey;

    if (modifier && !e.shiftKey && !e.altKey) {
      if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        this.executeCommand('bold');
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        this.executeCommand('italic');
      } else if (e.key === 'u' || e.key === 'U') {
        e.preventDefault();
        this.executeCommand('underline');
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        this.saveNow();
      } else if (e.key === '1') {
        e.preventDefault();
        this.executeCommand('heading', '1');
      } else if (e.key === '2') {
        e.preventDefault();
        this.executeCommand('heading', '2');
      } else if (e.key === '3') {
        e.preventDefault();
        this.executeCommand('heading', '3');
      } else if (e.key === '0') {
        e.preventDefault();
        this.executeCommand('paragraph');
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      document.execCommand('insertText', false, '    ');
    }
  }

  handleInput() {
    this.updateStats();

    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
    }

    if (this.onSave) {
      this.setSaveStatus('Saving…');
      this.saveTimeout = setTimeout(() => {
        this.saveNow();
      }, this.debounceMs);
    }
  }

  updateStats() {
    if (!this.onStatsChange) return;

    if (this.isScrivenings) {
      // Aggregate stats across all scrivenings cards
      let totalWords = 0;
      let totalChars = 0;
      const cards = this.containerEl.querySelectorAll('.scrivenings-section');
      cards.forEach(card => {
        const body = card.querySelector('.scrivenings-body');
        if (body) {
          const stats = calculateStats(body.innerText);
          totalWords += stats.words;
          totalChars += stats.characters;
        }
      });
      this.onStatsChange({
        words: totalWords,
        characters: totalChars,
        readingTimeMinutes: Math.ceil(totalWords / 225)
      });
    } else if (this.activeItem) {
      const stats = calculateStats(this.containerEl.innerText);
      this.onStatsChange(stats);
    }
  }

  setSaveStatus(status) {
    const el = document.getElementById('save-status-indicator');
    if (el) {
      el.textContent = status;
      if (status === 'All changes saved' || status === 'Saved') {
        el.className = 'status-badge saved';
      } else if (status === 'Saving…') {
        el.className = 'status-badge saving';
      } else {
        el.className = 'status-badge';
      }
    }
  }

  saveNow() {
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }

    if (this.isScrivenings) {
      // Save each modified section
      const sections = this.containerEl.querySelectorAll('.scrivenings-section');
      const updates = [];
      sections.forEach(sec => {
        const docId = sec.getAttribute('data-id');
        const body = sec.querySelector('.scrivenings-body');
        if (docId && body) {
          const md = htmlToMarkdown(body);
          updates.push({ id: docId, content: md });
        }
      });

      if (this.onSave) {
        this.onSave({ isScrivenings: true, updates });
      }
      this.setSaveStatus('All changes saved');
    } else if (this.activeItem) {
      const md = htmlToMarkdown(this.containerEl);
      this.activeItem.content = md;
      if (this.onSave) {
        this.onSave({ isScrivenings: false, item: this.activeItem });
      }
      this.setSaveStatus('All changes saved');
    }
  }

  // Load a single document
  loadDocument(item) {
    this.isScrivenings = false;
    this.scriveningsDocs = [];
    this.activeItem = item;

    if (!item) {
      this.containerEl.innerHTML = '<div class="editor-empty-state"><p>No document selected. Choose a page from the Binder on the left to begin writing.</p></div>';
      this.containerEl.removeAttribute('contenteditable');
      if (this.onStatsChange) this.onStatsChange({ words: 0, characters: 0, readingTimeMinutes: 0 });
      return;
    }

    this.containerEl.setAttribute('contenteditable', 'true');
    this.containerEl.innerHTML = markdownToHtml(item.content || '');
    this.updateStats();
    this.setSaveStatus('Saved');
  }

  // Load continuous scroll / Scrivenings mode
  loadScrivenings(folder, descendantDocs) {
    this.isScrivenings = true;
    this.scriveningsDocs = descendantDocs;
    this.activeItem = folder;

    if (!descendantDocs || descendantDocs.length === 0) {
      this.containerEl.removeAttribute('contenteditable');
      this.containerEl.innerHTML = `
        <div class="scrivenings-container">
          <div class="scrivenings-folder-header">
            <span class="folder-icon">📁</span>
            <h2>${escapeHtml(folder.title)}</h2>
            <p class="scrivenings-sub">This folder contains no written scenes yet. Click <strong>+ Page</strong> to add your first scene.</p>
          </div>
        </div>
      `;
      if (this.onStatsChange) this.onStatsChange({ words: 0, characters: 0, readingTimeMinutes: 0 });
      return;
    }

    this.containerEl.removeAttribute('contenteditable'); // Parent container shouldn't be editable directly

    let html = `
      <div class="scrivenings-container">
        <div class="scrivenings-folder-header">
          <div class="scrivenings-badge">Scrivenings Mode</div>
          <h2>${escapeHtml(folder.title)}</h2>
          <div class="scrivenings-meta">${descendantDocs.length} ${descendantDocs.length === 1 ? 'scene' : 'scenes'} stacked continuously</div>
        </div>
    `;

    descendantDocs.forEach((doc, idx) => {
      const stats = calculateStats(doc.content || '');
      html += `
        <div class="scrivenings-section" data-id="${doc.id}">
          <div class="scrivenings-scene-divider">
            <span class="scene-divider-label">${idx + 1}. ${escapeHtml(doc.title)}</span>
            <span class="scene-divider-words">${stats.words} words</span>
          </div>
          <div class="scrivenings-body" contenteditable="true" data-doc-id="${doc.id}">
            ${markdownToHtml(doc.content || '')}
          </div>
        </div>
      `;
    });

    html += `</div>`;
    this.containerEl.innerHTML = html;

    // Attach input listeners to each scrivenings-body
    const bodies = this.containerEl.querySelectorAll('.scrivenings-body');
    bodies.forEach(body => {
      body.addEventListener('input', () => {
        this.handleInput();
        // Update individual section word count badge
        const parentSec = body.closest('.scrivenings-section');
        if (parentSec) {
          const badge = parentSec.querySelector('.scene-divider-words');
          if (badge) {
            badge.textContent = `${calculateWordCount(body.innerText)} words`;
          }
        }
      });
      body.addEventListener('keydown', (e) => this.handleKeyDown(e));
    });

    this.updateStats();
    this.setSaveStatus('Saved');
  }
}
