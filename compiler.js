/**
 * compiler.js - Manuscript Compiler and Multi-Format Exporter
 * Stitches chapters and scenes into Markdown, Plain Text, HTML, and Print/PDF.
 */

import { calculateWordCount, markdownToHtml } from './editor.js';
import { buildDocxArchive, buildEpubArchive } from './zip-export.js';

export function getFlattenedManuscriptItems(items) {
  const manuscriptItems = items.filter(i => i.root_type === 'manuscript');
  const result = [];

  function traverse(parentId, depth = 0) {
    const children = manuscriptItems
      .filter(i => i.parent_id === parentId)
      .sort((a, b) => a.sort_order - b.sort_order);

    for (const child of children) {
      result.push({ ...child, depth });
      if (child.type === 'folder') {
        traverse(child.id, depth + 1);
      }
    }
  }

  traverse(null, 0);
  return result;
}

export function compileManuscript({
  project,
  selectedItems, // array of items in compilation order
  format = 'markdown', // 'markdown' | 'text' | 'html' | 'pdf'
  options = {
    includeTitlePage: true,
    sceneSeparator: '* * *',
    chapterPageBreak: true,
    fontFamily: 'serif', // 'serif' | 'sans-serif'
    fontSizePt: 12,
    lineSpacing: 1.5,
    marginCm: 2.5
  }
}) {
  const title = project.title || 'Untitled Manuscript';
  const author = project.author || 'Author';
  const totalWords = selectedItems.reduce((acc, it) => acc + calculateWordCount(it.content || ''), 0);

  if (format === 'markdown') {
    return compileMarkdown(title, author, totalWords, selectedItems, options);
  } else if (format === 'text') {
    return compilePlainText(title, author, totalWords, selectedItems, options);
  } else if (format === 'html' || format === 'pdf') {
    const paragraphIndent = options.paragraphIndent !== undefined
      ? Boolean(options.paragraphIndent)
      : Boolean(project?.settings?.paragraph_indent);
    return compileHtml(title, author, totalWords, selectedItems, { ...options, paragraphIndent }, format === 'pdf');
  } else if (format === 'docx') {
    const paragraphIndent = options.paragraphIndent !== undefined
      ? Boolean(options.paragraphIndent)
      : Boolean(project?.settings?.paragraph_indent);
    return buildDocxArchive({ title, author, totalWords, items: selectedItems, options: { ...options, paragraphIndent } });
  } else if (format === 'epub') {
    const paragraphIndent = options.paragraphIndent !== undefined
      ? Boolean(options.paragraphIndent)
      : Boolean(project?.settings?.paragraph_indent);
    return buildEpubArchive({ title, author, totalWords, items: selectedItems, options: { ...options, paragraphIndent } });
  }

  throw new Error(`Unsupported format: ${format}`);
}

function compileMarkdown(title, author, totalWords, items, options) {
  let md = '';

  if (options.includeTitlePage) {
    md += `# ${title}\n\n`;
    md += `**By ${author}**\n\n`;
    md += `*Approx. ${totalWords.toLocaleString('en-GB')} words*\n\n`;
    md += `---\n\n`;
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i];

    if (item.type === 'folder') {
      const headingPrefix = '#'.repeat(Math.min(item.depth + 1, 3));
      md += `\n\n${headingPrefix} ${item.title}\n\n`;
    } else {
      if (item.content) {
        md += item.content.trim() + '\n\n';
      }
      if (i < items.length - 1 && items[i + 1].type === 'document') {
        md += `${options.sceneSeparator}\n\n`;
      }
    }
  }

  return md.trim();
}

function compilePlainText(title, author, totalWords, items, options) {
  let txt = '';

  if (options.includeTitlePage) {
    txt += `${title.toUpperCase()}\n`;
    txt += `By ${author}\n\n`;
    txt += `Word Count: ${totalWords.toLocaleString('en-GB')}\n`;
    txt += `Date: ${new Date().toLocaleDateString('en-GB')}\n\n`;
    txt += `========================================================\n\n`;
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i];

    if (item.type === 'folder') {
      txt += `\n\n${item.title.toUpperCase()}\n\n`;
    } else {
      if (item.content) {
        // Strip markdown formatting symbols
        const clean = item.content
          .replace(/#{1,6}\s+/g, '')
          .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)')
          .replace(/<\/?u>/gi, '')
          .replace(/\*\*(.*?)\*\*/g, '$1')
          .replace(/\*(.*?)\*/g, '$1')
          .replace(/~~(.*?)~~/g, '$1')
          .replace(/^>\s+/gm, '')
          .trim();
        txt += clean + '\n\n';
      }
      if (i < items.length - 1 && items[i + 1].type === 'document') {
        txt += `   ${options.sceneSeparator}   \n\n`;
      }
    }
  }

  return txt.trim();
}

function compileHtml(title, author, totalWords, items, options, forPdf = false) {
  const fontStack = options.fontFamily === 'serif' 
    ? 'Georgia, "Times New Roman", Garamond, serif'
    : '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

  let bodyHtml = '';

  if (options.includeTitlePage) {
    bodyHtml += `
      <section class="title-page">
        <h1 class="book-title">${escapeHtml(title)}</h1>
        <p class="book-author">By ${escapeHtml(author)}</p>
        <p class="book-meta">Approx. ${totalWords.toLocaleString('en-GB')} words</p>
        <div class="title-divider"></div>
      </section>
    `;
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i];

    if (item.type === 'folder') {
      const tag = item.depth === 0 ? 'h1' : (item.depth === 1 ? 'h2' : 'h3');
      const pageBreakClass = options.chapterPageBreak ? 'chapter-break' : '';
      bodyHtml += `
        <div class="chapter-header ${pageBreakClass}">
          <${tag}>${escapeHtml(item.title)}</${tag}>
        </div>
      `;
    } else {
      bodyHtml += `
        <div class="scene-block">
          ${markdownToHtml(item.content || '')}
        </div>
      `;

      if (i < items.length - 1 && items[i + 1].type === 'document') {
        bodyHtml += `<div class="scene-break">${escapeHtml(options.sceneSeparator)}</div>`;
      }
    }
  }

  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(title)}</title>
  <style>
    @page {
      margin: ${options.marginCm}cm;
      size: A4;
      @bottom-right {
        content: counter(page);
      }
    }

    body {
      font-family: ${fontStack};
      font-size: ${options.fontSizePt}pt;
      line-height: ${options.lineSpacing};
      color: #1a1a1a;
      max-width: 800px;
      margin: 0 auto;
      padding: ${forPdf ? '0' : '40px 24px'};
      background-color: #ffffff;
    }

    .title-page {
      text-align: center;
      padding: 120px 0 80px 0;
      page-break-after: always;
    }

    .book-title {
      font-size: 2.4rem;
      letter-spacing: -0.02em;
      margin-bottom: 12px;
      font-weight: 700;
    }

    .book-author {
      font-size: 1.3rem;
      color: #4a4a4a;
      margin-bottom: 24px;
    }

    .book-meta {
      font-size: 0.95rem;
      color: #717171;
    }

    .title-divider {
      width: 80px;
      height: 2px;
      background: #333;
      margin: 40px auto 0 auto;
    }

    .chapter-break {
      page-break-before: always;
    }

    .chapter-header {
      margin-top: 50px;
      margin-bottom: 30px;
      text-align: center;
    }

    .chapter-header h1 {
      font-size: 1.8rem;
      margin: 0;
    }

    .chapter-header h2 {
      font-size: 1.4rem;
      margin: 0;
    }

    p {
      margin: 0 0 1.2em 0;
      text-align: justify;
      text-indent: ${options.paragraphIndent ? '1.5em' : '0'};
    }

    /* First paragraph after heading has no indent */
    .chapter-header + .scene-block > p:first-child,
    .scene-break + .scene-block > p:first-child,
    h1 + p, h2 + p, h3 + p {
      text-indent: 0;
    }

    .scene-break {
      text-align: center;
      letter-spacing: 0.4em;
      margin: 2em 0;
      color: #666;
    }

    blockquote {
      margin: 1.5em 2em;
      font-style: italic;
      color: #333;
    }

    a {
      color: #2c5e8a;
      text-decoration: underline;
    }

    @media print {
      body {
        padding: 0;
        max-width: none;
      }
      .no-print {
        display: none !important;
      }
      .chapter-break {
        page-break-before: always;
      }
    }
  </style>
</head>
<body>
  ${forPdf ? `<div class="no-print" style="position:fixed;top:10px;right:10px;background:#2c5e8a;color:white;padding:8px 16px;border-radius:6px;cursor:pointer;font-family:sans-serif;font-size:14px;box-shadow:0 2px 8px rgba(0,0,0,0.2)" onclick="window.print()">🖨️ Print / Save to PDF</div>` : ''}
  ${bodyHtml}
</body>
</html>`;
}

function escapeHtml(str = '') {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Triggers file download in browser
 */
export function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Opens formatted printable view for PDF generation via browser's Print dialog
 */
export function triggerPrintPdf(htmlContent) {
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert('Pop-up blocked. Please allow pop-ups for this site to generate the PDF print preview.');
    return;
  }
  printWindow.document.write(htmlContent);
  printWindow.document.close();
  printWindow.focus();
  // Allow rendering to finish before print dialog
  setTimeout(() => {
    printWindow.print();
  }, 400);
}
