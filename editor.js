/**
 * editor.js - Distraction-free WYSIWYG editor and Continuous View scroll engine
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

export function sanitizeUrl(rawUrl = '') {
  const trimmed = rawUrl.trim().replace(/&amp;/g, '&');
  if (!trimmed) return null;
  if (/^(https?:\/\/|mailto:|#|\/)/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function normaliseInputUrl(rawUrl = '') {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^(https?:\/\/|mailto:|#|\/)/i.test(trimmed)) {
    return trimmed;
  }
  // Reject dangerous schemes like javascript:, data:, vbscript:
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return null;
  }
  return `https://${trimmed}`;
}

function escapeAttr(str = '') {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatEmphasis(str = '') {
  let res = str;
  // Bold (** or __)
  res = res.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  res = res.replace(/__(.*?)__/g, '<strong>$1</strong>');

  // Italic (* or _)
  res = res.replace(/(^|[^*])\*(?!\*)(.*?)\*(?!\*)/g, '$1<em>$2</em>');
  res = res.replace(/(^|[^_])_(?!_)(.*?)_(?!_)/g, '$1<em>$2</em>');

  // Strikethrough (~~)
  res = res.replace(/~~(.*?)~~/g, '<del>$1</del>');

  // Safe underline tag (only exact attribute-free <u>...</u>, already escaped)
  res = res.replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/gi, '<u>$1</u>');
  return res;
}

function trimTrailingUrlPunctuation(url) {
  let clean = url;
  let trailing = '';
  while (clean.length > 0) {
    const last = clean[clean.length - 1];
    if (/[.,;:!?]/.test(last)) {
      trailing = last + trailing;
      clean = clean.slice(0, -1);
    } else if (last === ')') {
      const opens = (clean.match(/\(/g) || []).length;
      const closes = (clean.match(/\)/g) || []).length;
      if (closes > opens) {
        trailing = last + trailing;
        clean = clean.slice(0, -1);
      } else {
        break;
      }
    } else {
      break;
    }
  }
  return { url: clean, trailing };
}

function buildAnchorHtml(href, labelHtml) {
  return `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer" title="Click for options or Ctrl+Click to open">${labelHtml}</a>`;
}

function formatInline(text = '') {
  let res = escapeHtml(text);
  const tokens = [];
  const stash = (html) => {
    const idx = tokens.length;
    tokens.push(html);
    return `\u0000TOK${idx}\u0000`;
  };

  // 1. Protect inline code (`...`) first so URLs/underscores inside code stay untouched
  res = res.replace(/`([^`]+)`/g, (_, code) => stash(`<code>${code}</code>`));

  // 2. Standard Markdown links: [label](url)
  res = res.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, rawUrl) => {
    const safeUrl = sanitizeUrl(rawUrl);
    if (!safeUrl) return match;
    return stash(buildAnchorHtml(safeUrl, formatEmphasis(label)));
  });

  // 3. Auto-link bare http:// and https:// URLs
  res = res.replace(/(^|[\s(])(https?:\/\/[^\s<>"'\u0000]+)/gi, (match, prefix, rawUrl) => {
    const decoded = rawUrl.replace(/&amp;/g, '&');
    const { url, trailing } = trimTrailingUrlPunctuation(decoded);
    const safeUrl = sanitizeUrl(url);
    if (!safeUrl) return match;
    return `${prefix}${stash(buildAnchorHtml(safeUrl, escapeHtml(safeUrl)))}${escapeHtml(trailing)}`;
  });

  // 4. Emphasis and strikethrough
  res = formatEmphasis(res);

  // 5. Restore protected tokens
  res = res.replace(/\u0000TOK(\d+)\u0000/g, (_, i) => tokens[Number(i)]);

  return res;
}

function formatDocInline(text = '') {
  let res = escapeHtml(text);
  const tokens = [];
  const stash = (html) => {
    const idx = tokens.length;
    tokens.push(html);
    return `\u0000DTOK${idx}\u0000`;
  };

  // Inline code
  res = res.replace(/`([^`]+)`/g, (_, code) => stash(`<code>${code}</code>`));

  // Markdown links (including local .md cross-doc links)
  res = res.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, rawUrl) => {
    const cleanUrl = rawUrl.trim().replace(/&amp;/g, '&');
    if (/^[a-z0-9-]+\.md$/i.test(cleanUrl)) {
      return stash(`<a href="#" data-doc-file="${escapeAttr(cleanUrl.toLowerCase())}">${formatEmphasis(label)}</a>`);
    }
    const safeUrl = sanitizeUrl(cleanUrl);
    if (!safeUrl) return match;
    return stash(`<a href="${escapeAttr(safeUrl)}" target="_blank" rel="noopener noreferrer">${formatEmphasis(label)}</a>`);
  });

  // Bare http(s) URLs
  res = res.replace(/(^|[\s(])(https?:\/\/[^\s<>"'\u0000]+)/gi, (match, prefix, rawUrl) => {
    const decoded = rawUrl.replace(/&amp;/g, '&');
    const { url, trailing } = trimTrailingUrlPunctuation(decoded);
    const safeUrl = sanitizeUrl(url);
    if (!safeUrl) return match;
    return `${prefix}${stash(`<a href="${escapeAttr(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safeUrl)}</a>`)}${escapeHtml(trailing)}`;
  });

  res = formatEmphasis(res);
  res = res.replace(/\u0000DTOK(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
  return res;
}

/**
 * Full documentation Markdown renderer supporting fenced code blocks,
 * GitHub-style pipe tables, headings (H1-H4), lists, blockquotes, and cross-doc links.
 */
export function renderDocMarkdown(md = '') {
  if (!md) return '';
  const lines = md.split(/\r?\n/);
  const out = [];
  let inCode = false;
  let codeLines = [];
  let inList = false;
  let listType = null;
  let inQuote = false;
  let quoteLines = [];

  const flushList = () => {
    if (inList) {
      out.push(`</${listType}>`);
      inList = false;
      listType = null;
    }
  };

  const flushQuote = () => {
    if (inQuote) {
      out.push(`<blockquote>${quoteLines.map(l => `<p>${formatDocInline(l)}</p>`).join('')}</blockquote>`);
      quoteLines = [];
      inQuote = false;
    }
  };

  const splitTableRow = (row) =>
    row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

  const isTableSeparator = (row) => {
    const t = row.trim();
    return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(t);
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    // Fenced code blocks
    if (trimmed.startsWith('```')) {
      flushQuote();
      flushList();
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        inCode = false;
        codeLines = [];
      }
      continue;
    }

    if (inCode) {
      codeLines.push(raw);
      continue;
    }

    // Markdown pipe tables
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      flushQuote();
      flushList();
      const headers = splitTableRow(trimmed);
      i++; // skip separator line
      const rows = [];
      while (i + 1 < lines.length && lines[i + 1].trim().includes('|') && lines[i + 1].trim() !== '') {
        i++;
        rows.push(splitTableRow(lines[i]));
      }
      const thead = `<thead><tr>${headers.map(h => `<th>${formatDocInline(h)}</th>`).join('')}</tr></thead>`;
      const tbody = `<tbody>${rows.map(r => `<tr>${headers.map((_, idx) => `<td>${formatDocInline(r[idx] || '')}</td>`).join('')}</tr>`).join('')}</tbody>`;
      out.push(`<div class="doc-table-wrap"><table class="doc-table">${thead}${tbody}</table></div>`);
      continue;
    }

    // Horizontal rule
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(trimmed)) {
      flushQuote();
      flushList();
      out.push('<hr>');
      continue;
    }

    // Headings (H1-H4)
    const hMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (hMatch) {
      flushQuote();
      flushList();
      const lvl = hMatch[1].length;
      out.push(`<h${lvl}>${formatDocInline(hMatch[2])}</h${lvl}>`);
      continue;
    }

    // Blockquotes
    if (trimmed.startsWith('>')) {
      flushList();
      inQuote = true;
      quoteLines.push(trimmed.replace(/^>\s?/, ''));
      continue;
    } else {
      flushQuote();
    }

    // Lists
    const ulMatch = trimmed.match(/^[-*+]\s+(.*)$/);
    if (ulMatch) {
      if (!inList || listType !== 'ul') {
        flushList();
        out.push('<ul>');
        inList = true;
        listType = 'ul';
      }
      out.push(`<li>${formatDocInline(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.*)$/);
    if (olMatch) {
      if (!inList || listType !== 'ol') {
        flushList();
        out.push('<ol>');
        inList = true;
        listType = 'ol';
      }
      out.push(`<li>${formatDocInline(olMatch[1])}</li>`);
      continue;
    }

    flushList();

    if (!trimmed) continue;

    out.push(`<p>${formatDocInline(trimmed)}</p>`);
  }

  if (inCode) {
    out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }
  flushQuote();
  flushList();

  return out.join('\n');
}

/**
 * Split a bundled Markdown guide on level-2 (`## `) headings into navigable sections
 * while respecting fenced code blocks.
 */
export function splitMarkdownIntoGuideSections(md = '', { docKey = 'guide.md', fallbackTitle = 'Guide' } = {}) {
  const lines = String(md || '').split(/\r?\n/);
  let docTitle = fallbackTitle;
  let foundH1 = false;
  let inCode = false;

  const introLines = [];
  const rawSections = [];
  let currentSection = null;

  const trimOuterBlankAndRules = (arr) => {
    let start = 0;
    let end = arr.length;
    while (start < end && (arr[start].trim() === '' || /^---+$/.test(arr[start].trim()))) start++;
    while (end > start && (arr[end - 1].trim() === '' || /^---+$/.test(arr[end - 1].trim()))) end--;
    return arr.slice(start, end);
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inCode = !inCode;
    }

    if (!inCode && !foundH1 && !currentSection) {
      const h1 = trimmed.match(/^#\s+(.+)$/);
      if (h1) {
        docTitle = h1[1].trim();
        foundH1 = true;
        continue;
      }
    }

    if (!inCode) {
      const h2 = trimmed.match(/^##\s+(.+)$/);
      if (h2) {
        if (currentSection) {
          rawSections.push(currentSection);
        }
        currentSection = {
          title: h2[1].trim(),
          lines: []
        };
        continue;
      }
    }

    if (currentSection) {
      currentSection.lines.push(line);
    } else {
      introLines.push(line);
    }
  }

  if (currentSection) {
    rawSections.push(currentSection);
  }

  const intro = trimOuterBlankAndRules(introLines).join('\n');

  const sections = rawSections.length > 0
    ? rawSections.map((sec, idx) => {
        const body = trimOuterBlankAndRules(sec.lines).join('\n');
        const sectionMarkdown = body ? `# ${sec.title}\n\n${body}` : `# ${sec.title}`;
        return {
          id: `guide:${docKey}:${idx}`,
          docKey,
          index: idx,
          title: sec.title,
          markdown: sectionMarkdown,
          searchText: `${sec.title}\n${body}`.toLowerCase()
        };
      })
    : [
        {
          id: `guide:${docKey}:0`,
          docKey,
          index: 0,
          title: docTitle,
          markdown: String(md || '').trim(),
          searchText: `${docTitle}\n${md || ''}`.toLowerCase()
        }
      ];

  return {
    id: `guide:${docKey}`,
    docKey,
    title: docTitle,
    intro,
    fullMarkdown: String(md || ''),
    sections,
    searchText: `${docTitle}\n${md || ''}`.toLowerCase()
  };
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
      case 'u':
        return inner ? `<u>${inner}</u>` : '';
      case 'del':
      case 's':
        return inner ? `~~${inner}~~` : '';
      case 'code':
        return inner ? `\`${inner}\`` : '';
      case 'span': {
        if (!inner) return '';
        const style = (node.getAttribute('style') || '').toLowerCase();
        let out = inner;
        if (/font-weight\s*:\s*(bold|[6-9]00)/.test(style)) out = `**${out}**`;
        if (/font-style\s*:\s*italic/.test(style)) out = `*${out}*`;
        if (/text-decoration[^;]*underline/.test(style)) out = `<u>${out}</u>`;
        if (/text-decoration[^;]*line-through/.test(style)) out = `~~${out}~~`;
        return out;
      }
      case 'a': {
        const href = sanitizeUrl(node.getAttribute('href') || '');
        const label = inner.trim();
        if (!href) return label;
        if (label === href && /^https?:\/\//i.test(href)) {
          return href;
        }
        return `[${label || href}](${href})`;
      }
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
  // Strip inline formatting tags without splitting words, then replace remaining tags with spaces
  const plainText = textOrHtml
    .replace(/<\/?(?:u|b|i|em|strong|s|del|span|code)[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1');
  // Strip markdown symbols
  const clean = plainText
    .replace(/[*#_~`>+\-]/g, ' ')
    .trim();

  if (!clean) return 0;
  const words = clean.split(/\s+/).filter(w => w.length > 0);
  return words.length;
}

/**
 * Strip scripts, styles, comments, and non-content elements from pasted HTML
 */
export function stripUnsafeHtmlForPaste(rawHtml = '') {
  if (!rawHtml || typeof rawHtml !== 'string') return '';
  return rawHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|iframe|object|embed|head|meta|link|title)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(meta|link)\b[^>]*\/?>/gi, '')
    .trim();
}

/**
 * Normalise pasted plain text into clean Markdown paragraphs (no raw HTML/inline styles)
 */
export function normalisePastedPlainText(rawText = '') {
  return String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00A0/g, ' ')
    .replace(/\n{3,}/g, '\n\n');
}

/**
 * Convert cleaned Markdown from clipboard into either inline HTML (single plain line)
 * or block HTML (multi-line or block-level Markdown) for safe WYSIWYG insertion.
 */
export function buildCleanPasteHtml(cleanedMarkdown = '') {
  const md = String(cleanedMarkdown || '').replace(/\r\n/g, '\n');
  if (!md) return '';

  const isSingleInlineLine =
    !md.includes('\n') &&
    !/^(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+|(\*{3,}|-{3,}|_{3,})$)/.test(md.trim());

  if (isSingleInlineLine) {
    return formatInline(md);
  }
  return markdownToHtml(md);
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
// Pure Raw Markdown Formatting Helper (Exported for Unit Testing)
// -------------------------------------------------------------

export function applyMarkdownCommand(text = '', selStart = 0, selEnd = 0, cmd = '', value = null) {
  const src = String(text);
  const start = Math.max(0, Math.min(selStart, src.length));
  const end = Math.max(start, Math.min(selEnd, src.length));
  const selected = src.slice(start, end);

  const wrapInline = (prefix, suffix, placeholder) => {
    // Toggle off if already wrapped immediately around selection
    if (
      start >= prefix.length &&
      src.slice(start - prefix.length, start) === prefix &&
      src.slice(end, end + suffix.length) === suffix
    ) {
      const nextText = src.slice(0, start - prefix.length) + selected + src.slice(end + suffix.length);
      return {
        text: nextText,
        selStart: start - prefix.length,
        selEnd: end - prefix.length
      };
    }

    const inner = selected || placeholder;
    const inserted = `${prefix}${inner}${suffix}`;
    const nextText = src.slice(0, start) + inserted + src.slice(end);
    return {
      text: nextText,
      selStart: start + prefix.length,
      selEnd: start + prefix.length + inner.length
    };
  };

  const transformLines = (mapper) => {
    const lineStart = src.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const nextNl = src.indexOf('\n', end);
    const lineEnd = nextNl === -1 ? src.length : nextNl;
    const block = src.slice(lineStart, lineEnd);
    const lines = block.split('\n');
    const updatedBlock = lines.map((line, idx) => mapper(line, idx)).join('\n');
    const nextText = src.slice(0, lineStart) + updatedBlock + src.slice(lineEnd);
    return {
      text: nextText,
      selStart: lineStart,
      selEnd: lineStart + updatedBlock.length
    };
  };

  switch (cmd) {
    case 'bold':
      return wrapInline('**', '**', 'bold text');
    case 'italic':
      return wrapInline('*', '*', 'italic text');
    case 'strikeThrough':
      return wrapInline('~~', '~~', 'strikethrough');
    case 'underline':
      return wrapInline('<u>', '</u>', 'underlined text');
    case 'heading': {
      const level = Math.max(1, Math.min(6, parseInt(value, 10) || 1));
      const hashes = '#'.repeat(level) + ' ';
      return transformLines((line) => `${hashes}${line.replace(/^#{1,6}\s+/, '')}`);
    }
    case 'paragraph':
      return transformLines((line) =>
        line
          .replace(/^#{1,6}\s+/, '')
          .replace(/^>\s?/, '')
          .replace(/^[-*+]\s+/, '')
          .replace(/^\d+\.\s+/, '')
      );
    case 'blockquote':
      return transformLines((line) => (line.startsWith('> ') ? line.slice(2) : `> ${line}`));
    case 'insertUnorderedList':
      return transformLines((line) => (/^[-*+]\s+/.test(line) ? line.replace(/^[-*+]\s+/, '') : `- ${line}`));
    case 'insertOrderedList':
      return transformLines((line, idx) => (/^\d+\.\s+/.test(line) ? line.replace(/^\d+\.\s+/, '') : `${idx + 1}. ${line}`));
    case 'scene-divider': {
      const prefix = start > 0 && src[start - 1] !== '\n' ? '\n\n' : (start > 1 && src[start - 2] !== '\n' ? '\n' : '');
      const suffix = end < src.length && src[end] !== '\n' ? '\n\n' : '\n';
      const inserted = `${prefix}***${suffix}`;
      const nextText = src.slice(0, start) + inserted + src.slice(end);
      const caret = start + inserted.length;
      return { text: nextText, selStart: caret, selEnd: caret };
    }
    default:
      return { text: src, selStart: start, selEnd: end };
  }
}

// -------------------------------------------------------------
// WYSIWYG & Raw Markdown Editor Instance Manager
// -------------------------------------------------------------

export class EditorInstance {
  constructor({
    containerEl,
    toolbarEl,
    onSave,
    onStatsChange,
    onRequestLink,
    onModeChange = null,
    initialMode = 'wysiwyg',
    debounceMs = 600
  }) {
    this.containerEl = containerEl;
    this.toolbarEl = toolbarEl;
    this.onSave = onSave;
    this.onStatsChange = onStatsChange;
    this.onRequestLink = onRequestLink;
    this.onModeChange = onModeChange;
    this.mode = initialMode === 'markdown' ? 'markdown' : 'wysiwyg';
    this.debounceMs = debounceMs;

    this.activeItem = null;
    this.saveTimeout = null;
    this.pendingSavePromise = Promise.resolve();
    this.isContinuous = false;
    this.isReadOnly = false;
    this.continuousDocs = [];
    this.linkPopoverEl = null;
    this.lastFocusedTextarea = null;

    this.setupListeners();
    this.syncToolbarModeButtons();
  }

  setupListeners() {
    this.containerEl.addEventListener('input', () => {
      if (this.isReadOnly || this.mode === 'markdown') return; // Handled directly by raw textarea listeners
      this.hideLinkPopover();
      this.handleInput();
    });

    this.containerEl.addEventListener('keydown', (e) => {
      if (this.isReadOnly) return;
      this.handleKeyDown(e);
    });

    this.containerEl.addEventListener('paste', (e) => {
      if (this.isReadOnly || this.mode === 'markdown') return; // Let native plain-text paste handle raw Markdown
      this.handlePaste(e);
    });

    this.containerEl.addEventListener('click', (e) => {
      if (this.isReadOnly || this.mode === 'markdown') return;
      const anchor = e.target.closest('a[href]');
      if (anchor && this.containerEl.contains(anchor)) {
        const safeUrl = sanitizeUrl(anchor.getAttribute('href') || '');
        if (!safeUrl) return;
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          window.open(safeUrl, '_blank', 'noopener,noreferrer');
          this.hideLinkPopover();
          return;
        }
        e.preventDefault();
        this.showLinkPopover(anchor, safeUrl);
      } else {
        this.hideLinkPopover();
      }
    });

    document.addEventListener('click', (e) => {
      if (
        this.linkPopoverEl &&
        !this.linkPopoverEl.contains(e.target) &&
        !e.target.closest('a[href]')
      ) {
        this.hideLinkPopover();
      }
    });

    if (this.toolbarEl) {
      this.toolbarEl.addEventListener('mousedown', (e) => {
        // Preserve editor text selection when clicking toolbar buttons
        if (e.target.closest('button[data-cmd]')) {
          e.preventDefault();
        }
      });

      this.toolbarEl.addEventListener('click', (e) => {
        const modeBtn = e.target.closest('button[data-editor-mode]');
        if (modeBtn) {
          e.preventDefault();
          const nextMode = modeBtn.getAttribute('data-editor-mode');
          this.setMode(nextMode);
          return;
        }

        const btn = e.target.closest('button[data-cmd]');
        if (!btn) return;
        e.preventDefault();
        const cmd = btn.getAttribute('data-cmd');
        const val = btn.getAttribute('data-val') || null;
        this.executeCommand(cmd, val);
      });
    }
  }

  getMode() {
    return this.mode;
  }

  syncToolbarModeButtons() {
    if (!this.toolbarEl) return;
    this.toolbarEl.querySelectorAll('button[data-editor-mode]').forEach(btn => {
      const isActive = btn.getAttribute('data-editor-mode') === this.mode;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
  }

  setMode(nextMode) {
    if (this.isReadOnly) return;
    const targetMode = nextMode === 'markdown' ? 'markdown' : 'wysiwyg';
    if (targetMode === this.mode) {
      this.syncToolbarModeButtons();
      return;
    }

    // Flush current content from active DOM/textarea before re-rendering in the new mode
    if (this.activeItem) {
      this.saveNow();
    }

    this.mode = targetMode;
    this.syncToolbarModeButtons();

    if (this.isContinuous && this.activeItem) {
      this.loadContinuousView(this.activeItem, this.continuousDocs);
    } else if (this.activeItem) {
      this.loadDocument(this.activeItem);
    } else {
      this.containerEl.classList.toggle('raw-markdown-mode', this.mode === 'markdown');
    }

    if (this.onModeChange) {
      this.onModeChange(this.mode);
    }
  }

  toggleMode() {
    this.setMode(this.mode === 'markdown' ? 'wysiwyg' : 'markdown');
  }

  getActiveTextarea() {
    const active = document.activeElement;
    if (active && active.tagName === 'TEXTAREA' && this.containerEl.contains(active)) {
      return active;
    }
    if (this.lastFocusedTextarea && this.containerEl.contains(this.lastFocusedTextarea)) {
      return this.lastFocusedTextarea;
    }
    return this.containerEl.querySelector('textarea.raw-markdown-textarea');
  }

  autoResizeTextarea(textarea) {
    if (!textarea) return;
    const minHeight = this.isContinuous ? 140 : Math.round(window.innerHeight * 0.72);
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.max(textarea.scrollHeight + 4, minHeight)}px`;
  }

  getActiveAnchor() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    let node = sel.anchorNode;
    if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement;
    const anchor = node ? node.closest('a[href]') : null;
    return anchor && this.containerEl.contains(anchor) ? anchor : null;
  }

  captureSelectionRange() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!this.containerEl.contains(range.commonAncestorContainer)) return null;
    return range.cloneRange();
  }

  requestLinkDialog(existingAnchor = null) {
    this.hideLinkPopover();

    if (this.mode === 'markdown') {
      const textarea = this.getActiveTextarea();
      if (!textarea) return;
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? textarea.value.length;
      const selectedText = textarea.value.slice(start, end);
      const initialUrl = /^https?:\/\//i.test(selectedText.trim()) ? selectedText.trim() : '';

      if (this.onRequestLink) {
        this.onRequestLink({
          editor: this,
          label: selectedText,
          url: initialUrl,
          existingAnchor: null,
          savedRange: { isTextarea: true, textarea, start, end }
        });
      }
      return;
    }

    const anchor = existingAnchor || this.getActiveAnchor();
    const savedRange = this.captureSelectionRange();
    const selectedText = anchor
      ? anchor.textContent
      : (savedRange ? savedRange.toString() : '');
    const initialUrl = anchor
      ? (anchor.getAttribute('href') || '')
      : (/^https?:\/\//i.test(selectedText.trim()) ? selectedText.trim() : '');

    if (this.onRequestLink) {
      this.onRequestLink({
        editor: this,
        label: selectedText,
        url: initialUrl,
        existingAnchor: anchor,
        savedRange
      });
    }
  }

  insertOrUpdateLink({ url, label, savedRange = null, existingAnchor = null }) {
    const safeUrl = normaliseInputUrl(url);
    if (!safeUrl) return false;
    const linkLabel = (label || '').trim() || safeUrl;

    if (this.mode === 'markdown') {
      const textarea = (savedRange && savedRange.isTextarea && this.containerEl.contains(savedRange.textarea))
        ? savedRange.textarea
        : this.getActiveTextarea();
      if (!textarea) return false;
      const start = savedRange && savedRange.isTextarea ? savedRange.start : (textarea.selectionStart ?? textarea.value.length);
      const end = savedRange && savedRange.isTextarea ? savedRange.end : (textarea.selectionEnd ?? textarea.value.length);
      const mdLink = `[${linkLabel}](${safeUrl})`;
      textarea.value = textarea.value.slice(0, start) + mdLink + textarea.value.slice(end);
      const caret = start + mdLink.length;
      textarea.focus();
      textarea.setSelectionRange(caret, caret);
      this.autoResizeTextarea(textarea);
      this.handleInput();
      return true;
    }

    if (existingAnchor && this.containerEl.contains(existingAnchor)) {
      existingAnchor.setAttribute('href', safeUrl);
      existingAnchor.setAttribute('target', '_blank');
      existingAnchor.setAttribute('rel', 'noopener noreferrer');
      existingAnchor.setAttribute('title', 'Click for options or Ctrl+Click to open');
      existingAnchor.textContent = linkLabel;
      this.handleInput();
      return true;
    }

    const anchor = document.createElement('a');
    anchor.setAttribute('href', safeUrl);
    anchor.setAttribute('target', '_blank');
    anchor.setAttribute('rel', 'noopener noreferrer');
    anchor.setAttribute('title', 'Click for options or Ctrl+Click to open');
    anchor.textContent = linkLabel;

    const sel = window.getSelection();
    let range = savedRange;
    if (!range || !this.containerEl.contains(range.commonAncestorContainer)) {
      const targetBody = this.isContinuous
        ? this.containerEl.querySelector('.continuous-body')
        : this.containerEl;
      if (!targetBody) return false;
      targetBody.focus();
      range = document.createRange();
      range.selectNodeContents(targetBody);
      range.collapse(false);
    }

    range.deleteContents();
    range.insertNode(anchor);

    // Place a trailing space after the link and move caret outside the anchor
    const spaceNode = document.createTextNode('\u00A0');
    anchor.parentNode.insertBefore(spaceNode, anchor.nextSibling);
    const afterRange = document.createRange();
    afterRange.setStartAfter(spaceNode);
    afterRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(afterRange);

    this.handleInput();
    return true;
  }

  removeLink(anchorEl) {
    if (!anchorEl || !this.containerEl.contains(anchorEl)) return;
    const textNode = document.createTextNode(anchorEl.textContent || '');
    anchorEl.parentNode.replaceChild(textNode, anchorEl);
    this.hideLinkPopover();
    this.handleInput();
  }

  showLinkPopover(anchorEl, safeUrl) {
    this.hideLinkPopover();
    const pop = document.createElement('div');
    pop.className = 'link-popover';

    const urlPreview = document.createElement('a');
    urlPreview.className = 'link-popover-url';
    urlPreview.href = safeUrl;
    urlPreview.target = '_blank';
    urlPreview.rel = 'noopener noreferrer';
    urlPreview.textContent = safeUrl;
    urlPreview.title = safeUrl;

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'link-popover-btn';
    openBtn.textContent = 'Open ↗';
    openBtn.addEventListener('click', () => {
      window.open(safeUrl, '_blank', 'noopener,noreferrer');
      this.hideLinkPopover();
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'link-popover-btn';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => {
      this.requestLinkDialog(anchorEl);
    });

    const unlinkBtn = document.createElement('button');
    unlinkBtn.type = 'button';
    unlinkBtn.className = 'link-popover-btn';
    unlinkBtn.textContent = 'Unlink';
    unlinkBtn.addEventListener('click', () => {
      this.removeLink(anchorEl);
    });

    pop.appendChild(urlPreview);
    pop.appendChild(openBtn);
    pop.appendChild(editBtn);
    pop.appendChild(unlinkBtn);
    document.body.appendChild(pop);

    const rect = anchorEl.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - popRect.width - 12));
    const top = Math.min(rect.bottom + 6, window.innerHeight - popRect.height - 12);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;

    this.linkPopoverEl = pop;
  }

  hideLinkPopover() {
    if (this.linkPopoverEl) {
      this.linkPopoverEl.remove();
      this.linkPopoverEl = null;
    }
  }

  tryAutoConvertLinkBeforeCaret() {
    const sel = window.getSelection();
    if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    if (!node || node.nodeType !== Node.TEXT_NODE) return false;
    if (!this.containerEl.contains(node)) return false;
    if (node.parentElement && node.parentElement.closest('a, code')) return false;

    const offset = range.startOffset;
    const before = node.textContent.slice(0, offset);
    const after = node.textContent.slice(offset);

    let matchStart = -1;
    let linkUrl = null;
    let linkLabel = null;
    let trailingPunct = '';

    // 1. Check standard Markdown link syntax [label](url)
    const mdMatch = before.match(/\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (mdMatch) {
      const safe = sanitizeUrl(mdMatch[2]);
      if (safe) {
        matchStart = before.length - mdMatch[0].length;
        linkLabel = mdMatch[1];
        linkUrl = safe;
      }
    }

    // 2. Otherwise check bare https:// or http:// URL
    if (matchStart === -1) {
      const urlMatch = before.match(/(?:^|[\s(])(https?:\/\/[^\s<>"]+)$/i);
      if (urlMatch) {
        const raw = urlMatch[1];
        const { url, trailing } = trimTrailingUrlPunctuation(raw);
        const safe = sanitizeUrl(url);
        if (safe) {
          matchStart = before.length - raw.length;
          linkLabel = safe;
          linkUrl = safe;
          trailingPunct = trailing;
        }
      }
    }

    if (matchStart === -1 || !linkUrl) return false;

    const prefixText = before.slice(0, matchStart);
    const anchor = document.createElement('a');
    anchor.setAttribute('href', linkUrl);
    anchor.setAttribute('target', '_blank');
    anchor.setAttribute('rel', 'noopener noreferrer');
    anchor.setAttribute('title', 'Click for options or Ctrl+Click to open');
    anchor.textContent = linkLabel;

    const parent = node.parentNode;
    if (prefixText) {
      parent.insertBefore(document.createTextNode(prefixText), node);
    }
    parent.insertBefore(anchor, node);
    const suffixNode = document.createTextNode(trailingPunct + after);
    parent.insertBefore(suffixNode, node);
    parent.removeChild(node);

    const nextRange = document.createRange();
    nextRange.setStart(suffixNode, trailingPunct.length);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);

    return true;
  }

  handlePaste(e) {
    const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    const html = e.clipboardData ? e.clipboardData.getData('text/html') : '';
    if (!text && !html) return;

    const trimmed = text.trim();
    const isSingleBareUrl = /^https?:\/\/[^\s<>"]+$/i.test(trimmed);
    const isSingleMdLink = /^\[([^\]]+)\]\(([^)\s]+)\)$/.test(trimmed);

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!this.containerEl.contains(range.commonAncestorContainer)) return;

    if (isSingleBareUrl || isSingleMdLink) {
      e.preventDefault();
      if (isSingleMdLink) {
        const m = trimmed.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
        const safe = sanitizeUrl(m[2]);
        if (safe) {
          this.insertOrUpdateLink({ url: safe, label: m[1], savedRange: range.cloneRange() });
          return;
        }
      } else {
        const selectedLabel = range.toString().trim();
        this.insertOrUpdateLink({
          url: trimmed,
          label: selectedLabel || trimmed,
          savedRange: range.cloneRange()
        });
        return;
      }
    }

    // Sanitise rich-text or multi-line paste so inline styles, scripts, and Word/Docs clutter never enter the canvas
    e.preventDefault();
    let cleanedMarkdown = '';
    if (html && typeof DOMParser !== 'undefined') {
      const stripped = stripUnsafeHtmlForPaste(html);
      if (stripped) {
        const parsed = new DOMParser().parseFromString(stripped, 'text/html');
        if (parsed && parsed.body) {
          cleanedMarkdown = htmlToMarkdown(parsed.body);
        }
      }
    }
    if (!cleanedMarkdown) {
      cleanedMarkdown = normalisePastedPlainText(text);
    }

    const cleanHtml = buildCleanPasteHtml(cleanedMarkdown);
    if (cleanHtml) {
      document.execCommand('insertHTML', false, cleanHtml);
    } else if (text) {
      document.execCommand('insertText', false, normalisePastedPlainText(text));
    }
    this.handleInput();
  }

  executeCommand(cmd, value = null) {
    if (cmd === 'link') {
      this.requestLinkDialog();
      return;
    }

    if (this.mode === 'markdown') {
      const textarea = this.getActiveTextarea();
      if (!textarea) return;
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? textarea.value.length;
      const updated = applyMarkdownCommand(textarea.value, start, end, cmd, value);
      textarea.value = updated.text;
      textarea.focus();
      textarea.setSelectionRange(updated.selStart, updated.selEnd);
      this.autoResizeTextarea(textarea);
      this.handleInput();
      return;
    }

    if (!this.isContinuous) {
      this.containerEl.focus();
    }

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

    if (e.key === 'Escape') {
      this.hideLinkPopover();
      return;
    }

    if (this.mode !== 'markdown' && !modifier && !e.altKey && (e.key === ' ' || e.key === 'Enter')) {
      if (this.tryAutoConvertLinkBeforeCaret()) {
        this.handleInput();
      }
    }

    if (modifier && !e.shiftKey && !e.altKey) {
      if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        this.requestLinkDialog();
      } else if (e.key === 'b' || e.key === 'B') {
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
      if (this.mode === 'markdown') {
        const textarea = this.getActiveTextarea();
        if (textarea) {
          const start = textarea.selectionStart ?? textarea.value.length;
          const end = textarea.selectionEnd ?? textarea.value.length;
          textarea.value = textarea.value.slice(0, start) + '    ' + textarea.value.slice(end);
          textarea.setSelectionRange(start + 4, start + 4);
          this.handleInput();
        }
      } else {
        document.execCommand('insertText', false, '    ');
      }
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

    if (this.isContinuous) {
      // Aggregate stats across all stacked sections
      let totalWords = 0;
      let totalChars = 0;
      const cards = this.containerEl.querySelectorAll('.continuous-section');
      cards.forEach(card => {
        const body = card.querySelector('.continuous-body');
        if (body) {
          const textVal = body.tagName === 'TEXTAREA' ? body.value : body.innerText;
          const stats = calculateStats(textVal);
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
      const textarea = this.mode === 'markdown'
        ? this.containerEl.querySelector('textarea.raw-markdown-textarea')
        : null;
      const textVal = textarea ? textarea.value : this.containerEl.innerText;
      const stats = calculateStats(textVal);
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

  hasPendingSave() {
    return Boolean(this.saveTimeout);
  }

  getCurrentMarkdown() {
    if (this.isReadOnly) return '';
    if (this.isContinuous) {
      return Array.from(this.containerEl.querySelectorAll('.continuous-section'))
        .map(sec => {
          const body = sec.querySelector('.continuous-body');
          if (!body) return '';
          return body.tagName === 'TEXTAREA' ? body.value : htmlToMarkdown(body);
        })
        .join('\n\n');
    }
    if (!this.activeItem) return '';
    const textarea = this.mode === 'markdown'
      ? this.containerEl.querySelector('textarea.raw-markdown-textarea')
      : null;
    return textarea ? textarea.value : htmlToMarkdown(this.containerEl);
  }

  saveNow() {
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }

    if (this.isReadOnly) return Promise.resolve();

    let savePromise = Promise.resolve();

    if (this.isContinuous) {
      // Save each modified section
      const sections = this.containerEl.querySelectorAll('.continuous-section');
      const updates = [];
      sections.forEach(sec => {
        const docId = sec.getAttribute('data-id');
        const body = sec.querySelector('.continuous-body');
        if (docId && body) {
          const md = body.tagName === 'TEXTAREA' ? body.value : htmlToMarkdown(body);
          updates.push({ id: docId, content: md });
          const docRef = this.continuousDocs.find(d => d.id === docId);
          if (docRef) docRef.content = md;
        }
      });

      if (this.onSave) {
        savePromise = Promise.resolve(this.onSave({ isContinuous: true, updates }));
      }
      this.setSaveStatus('All changes saved');
    } else if (this.activeItem) {
      const textarea = this.mode === 'markdown'
        ? this.containerEl.querySelector('textarea.raw-markdown-textarea')
        : null;
      const md = textarea ? textarea.value : htmlToMarkdown(this.containerEl);
      this.activeItem.content = md;
      if (this.onSave) {
        savePromise = Promise.resolve(this.onSave({ isContinuous: false, item: this.activeItem }));
      }
      this.setSaveStatus('All changes saved');
    }

    this.pendingSavePromise = savePromise;
    return savePromise;
  }

  // Load a read-only formatted documentation / guide view
  loadReadOnlyView(html) {
    this.hideLinkPopover();
    this.isContinuous = false;
    this.isReadOnly = true;
    this.continuousDocs = [];
    this.activeItem = null;
    this.lastFocusedTextarea = null;

    this.containerEl.classList.remove('raw-markdown-mode');
    this.containerEl.classList.add('guide-read-only-mode');
    this.containerEl.removeAttribute('contenteditable');
    if (this.toolbarEl) {
      this.toolbarEl.style.display = 'none';
    }
    this.containerEl.innerHTML = html;

    const scroller = this.containerEl.closest('.editor-scroll-container');
    if (scroller) scroller.scrollTop = 0;
  }

  // Load a single document
  loadDocument(item) {
    this.hideLinkPopover();
    this.isContinuous = false;
    this.isReadOnly = false;
    this.continuousDocs = [];
    this.activeItem = item;
    this.lastFocusedTextarea = null;
    this.containerEl.classList.remove('guide-read-only-mode');
    if (this.toolbarEl) {
      this.toolbarEl.style.display = '';
    }

    if (!item) {
      this.containerEl.classList.remove('raw-markdown-mode');
      this.containerEl.innerHTML = '<div class="editor-empty-state"><p>No document selected. Choose a page from the Navigator on the left to begin writing.</p></div>';
      this.containerEl.removeAttribute('contenteditable');
      if (this.onStatsChange) this.onStatsChange({ words: 0, characters: 0, readingTimeMinutes: 0 });
      return;
    }

    if (this.mode === 'markdown') {
      this.containerEl.removeAttribute('contenteditable');
      this.containerEl.classList.add('raw-markdown-mode');
      this.containerEl.innerHTML = '';

      const textarea = document.createElement('textarea');
      textarea.className = 'raw-markdown-textarea';
      textarea.setAttribute('spellcheck', 'true');
      textarea.setAttribute('aria-label', 'Raw Markdown editor');
      textarea.placeholder = 'Write raw Markdown here…';
      textarea.value = item.content || '';

      textarea.addEventListener('focus', () => {
        this.lastFocusedTextarea = textarea;
      });
      textarea.addEventListener('input', () => {
        this.autoResizeTextarea(textarea);
        this.handleInput();
      });

      this.containerEl.appendChild(textarea);
      this.lastFocusedTextarea = textarea;
      this.autoResizeTextarea(textarea);
    } else {
      this.containerEl.classList.remove('raw-markdown-mode');
      this.containerEl.setAttribute('contenteditable', 'true');
      this.containerEl.innerHTML = markdownToHtml(item.content || '');
    }

    this.updateStats();
    this.setSaveStatus('Saved');
  }

  // Load Continuous View (stacked pages) mode
  loadContinuousView(folder, descendantDocs) {
    this.hideLinkPopover();
    this.isContinuous = true;
    this.isReadOnly = false;
    this.continuousDocs = descendantDocs;
    this.activeItem = folder;
    this.lastFocusedTextarea = null;
    this.containerEl.classList.remove('guide-read-only-mode');
    if (this.toolbarEl) {
      this.toolbarEl.style.display = '';
    }

    if (!descendantDocs || descendantDocs.length === 0) {
      this.containerEl.classList.remove('raw-markdown-mode');
      this.containerEl.removeAttribute('contenteditable');
      this.containerEl.innerHTML = `
        <div class="continuous-container">
          <div class="continuous-folder-header">
            <span class="folder-icon">📁</span>
            <h2>${escapeHtml(folder.title)}</h2>
            <p class="continuous-sub">This folder contains no written pages yet. Click <strong>+ Page</strong> to add your first page.</p>
          </div>
        </div>
      `;
      if (this.onStatsChange) this.onStatsChange({ words: 0, characters: 0, readingTimeMinutes: 0 });
      return;
    }

    this.containerEl.removeAttribute('contenteditable'); // Parent container shouldn't be editable directly
    this.containerEl.classList.toggle('raw-markdown-mode', this.mode === 'markdown');

    let html = `
      <div class="continuous-container">
        <div class="continuous-folder-header">
          <div class="continuous-badge">${this.mode === 'markdown' ? 'Continuous View · Raw Markdown' : 'Continuous View'}</div>
          <h2>${escapeHtml(folder.title)}</h2>
          <div class="continuous-meta">${descendantDocs.length} ${descendantDocs.length === 1 ? 'page' : 'pages'} stacked continuously</div>
        </div>
    `;

    descendantDocs.forEach((doc, idx) => {
      const stats = calculateStats(doc.content || '');
      if (this.mode === 'markdown') {
        html += `
          <div class="continuous-section" data-id="${doc.id}">
            <div class="continuous-scene-divider">
              <span class="scene-divider-label">${idx + 1}. ${escapeHtml(doc.title)}</span>
              <span class="scene-divider-words">${stats.words} words</span>
            </div>
            <textarea class="continuous-body raw-markdown-textarea continuous-raw-textarea" data-doc-id="${doc.id}" spellcheck="true" aria-label="Raw Markdown for ${escapeAttr(doc.title)}"></textarea>
          </div>
        `;
      } else {
        html += `
          <div class="continuous-section" data-id="${doc.id}">
            <div class="continuous-scene-divider">
              <span class="scene-divider-label">${idx + 1}. ${escapeHtml(doc.title)}</span>
              <span class="scene-divider-words">${stats.words} words</span>
            </div>
            <div class="continuous-body" contenteditable="true" data-doc-id="${doc.id}">
              ${markdownToHtml(doc.content || '')}
            </div>
          </div>
        `;
      }
    });

    html += `</div>`;
    this.containerEl.innerHTML = html;

    // Attach input listeners to each continuous-body
    const bodies = this.containerEl.querySelectorAll('.continuous-body');
    bodies.forEach((body, idx) => {
      if (body.tagName === 'TEXTAREA') {
        body.value = descendantDocs[idx]?.content || '';
        this.autoResizeTextarea(body);
        body.addEventListener('focus', () => {
          this.lastFocusedTextarea = body;
        });
      }

      body.addEventListener('input', () => {
        if (body.tagName === 'TEXTAREA') {
          this.autoResizeTextarea(body);
        }
        this.handleInput();
        // Update individual section word count badge
        const parentSec = body.closest('.continuous-section');
        if (parentSec) {
          const badge = parentSec.querySelector('.scene-divider-words');
          if (badge) {
            const textVal = body.tagName === 'TEXTAREA' ? body.value : body.innerText;
            badge.textContent = `${calculateWordCount(textVal)} words`;
          }
        }
      });
    });

    this.updateStats();
    this.setSaveStatus('Saved');
  }
}
