/**
 * zip-export.js - Zero-dependency ZIP, Microsoft Word (.docx), and EPUB 3 (.epub) exporter
 * Builds standards-compliant uncompressed (STORE) ZIP archives purely in vanilla JS
 * so Manuscript Studio works 100% offline in browsers and Node tests.
 */

import { markdownToHtml, sanitizeUrl } from './editor.js';

const textEncoder = new TextEncoder();

// -------------------------------------------------------------
// IEEE 802.3 CRC-32 & Minimal Standards-Compliant ZIP Builder
// -------------------------------------------------------------

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date = new Date()) {
  const year = Math.max(1980, date.getUTCFullYear());
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Build an uncompressed (STORE, method 0) ZIP archive from [{ name, data }].
 * Entry order is preserved verbatim (required by EPUB 3 so "mimetype" is first).
 */
export function buildZipArchive(entries = [], now = new Date()) {
  const { dosTime, dosDate } = toDosTimeDate(now);
  const prepared = entries.map((entry) => {
    const nameBytes = textEncoder.encode(String(entry.name || ''));
    const dataBytes = entry.data instanceof Uint8Array
      ? entry.data
      : textEncoder.encode(String(entry.data ?? ''));
    return {
      nameBytes,
      dataBytes,
      crc: crc32(dataBytes)
    };
  });

  // Compute exact byte sizes
  let localSectionSize = 0;
  let centralSectionSize = 0;
  for (const item of prepared) {
    localSectionSize += 30 + item.nameBytes.length + item.dataBytes.length;
    centralSectionSize += 46 + item.nameBytes.length;
  }

  const totalSize = localSectionSize + centralSectionSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  let offset = 0;
  const localOffsets = [];

  // 1. Local file headers + file data
  for (const item of prepared) {
    localOffsets.push(offset);
    view.setUint32(offset, 0x04034b50, true); // Local file header signature
    view.setUint16(offset + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(offset + 6, 0x0800, true); // General purpose flag: UTF-8 names
    view.setUint16(offset + 8, 0, true); // Compression method: 0 (STORE)
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, item.crc, true);
    view.setUint32(offset + 18, item.dataBytes.length, true);
    view.setUint32(offset + 22, item.dataBytes.length, true);
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true); // Extra field length
    out.set(item.nameBytes, offset + 30);
    offset += 30 + item.nameBytes.length;
    out.set(item.dataBytes, offset);
    offset += item.dataBytes.length;
  }

  // 2. Central directory records
  const centralDirStart = offset;
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i];
    view.setUint32(offset, 0x02014b50, true); // Central directory signature
    view.setUint16(offset + 4, 20, true); // Version made by
    view.setUint16(offset + 6, 20, true); // Version needed
    view.setUint16(offset + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(offset + 10, 0, true); // STORE
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, item.crc, true);
    view.setUint32(offset + 20, item.dataBytes.length, true);
    view.setUint32(offset + 24, item.dataBytes.length, true);
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true); // Extra length
    view.setUint16(offset + 32, 0, true); // Comment length
    view.setUint16(offset + 34, 0, true); // Disk number start
    view.setUint16(offset + 36, 0, true); // Internal attrs
    view.setUint32(offset + 38, 0, true); // External attrs
    view.setUint32(offset + 42, localOffsets[i], true); // Relative offset of local header
    out.set(item.nameBytes, offset + 46);
    offset += 46 + item.nameBytes.length;
  }

  // 3. End of central directory record (EOCD)
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralSectionSize, true);
  view.setUint32(offset + 16, centralDirStart, true);
  view.setUint16(offset + 20, 0, true);

  return out;
}

// -------------------------------------------------------------
// XML Safety Helpers
// -------------------------------------------------------------

function stripInvalidXmlChars(str = '') {
  // Remove XML 1.0 illegal control characters while preserving \t, \n, \r
  return String(str || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

function escapeXml(str = '') {
  return stripInvalidXmlChars(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// -------------------------------------------------------------
// Microsoft Word (.docx / OOXML) Generator
// -------------------------------------------------------------

/**
 * Parse inline Markdown runs (bold, italic, underline, strike, inline code, links)
 * into structured segments for WordprocessingML <w:r> / <w:hyperlink> generation.
 */
function parseInlineRuns(text = '', linkRegistry = null) {
  const runs = [];
  const src = stripInvalidXmlChars(text);
  const pattern = /(`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*\*[^*]+\*\*|__[^_]+__|<u>[\s\S]*?<\/u>|~~[^~]+~~|\*(?!\*)[^*]+\*|_(?!_)[^_]+_)/gi;

  let lastIdx = 0;
  let match;
  while ((match = pattern.exec(src)) !== null) {
    if (match.index > lastIdx) {
      runs.push({ text: src.slice(lastIdx, match.index) });
    }

    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      runs.push({ text: token.slice(1, -1), code: true });
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      const safeHref = m ? sanitizeUrl(m[2]) : null;
      if (m && safeHref && linkRegistry) {
        const rId = linkRegistry.add(safeHref);
        runs.push({ text: m[1], linkId: rId });
      } else {
        runs.push({ text: m ? m[1] : token });
      }
    } else if ((token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else if (/^<u>[\s\S]*<\/u>$/i.test(token)) {
      runs.push({ text: token.slice(3, -4), underline: true });
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      runs.push({ text: token.slice(2, -2), strike: true });
    } else if ((token.startsWith('*') && token.endsWith('*')) || (token.startsWith('_') && token.endsWith('_'))) {
      runs.push({ text: token.slice(1, -1), italic: true });
    } else {
      runs.push({ text: token });
    }

    lastIdx = pattern.lastIndex;
  }

  if (lastIdx < src.length) {
    runs.push({ text: src.slice(lastIdx) });
  }
  return runs;
}

function renderDocxRun(run) {
  const props = [];
  if (run.bold) props.push('<w:b/>');
  if (run.italic) props.push('<w:i/>');
  if (run.underline) props.push('<w:u w:val="single"/>');
  if (run.strike) props.push('<w:strike/>');
  if (run.code) props.push('<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/>');
  if (run.linkId) {
    props.push('<w:color w:val="2C5E8A"/>');
    props.push('<w:u w:val="single"/>');
  }

  const rPr = props.length ? `<w:rPr>${props.join('')}</w:rPr>` : '';
  const rXml = `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(run.text || '')}</w:t></w:r>`;

  if (run.linkId) {
    return `<w:hyperlink r:id="${escapeXml(run.linkId)}">${rXml}</w:hyperlink>`;
  }
  return rXml;
}

function renderDocxParagraph(runsXml, { styleId = null, pageBreakBefore = false, align = null, noIndent = false } = {}) {
  const pPrParts = [];
  if (styleId) pPrParts.push(`<w:pStyle w:val="${escapeXml(styleId)}"/>`);
  if (pageBreakBefore) pPrParts.push('<w:pageBreakBefore/>');
  if (align) pPrParts.push(`<w:jc w:val="${escapeXml(align)}"/>`);
  if (noIndent) pPrParts.push('<w:ind w:firstLine="0"/>');
  const pPr = pPrParts.length ? `<w:pPr>${pPrParts.join('')}</w:pPr>` : '';
  return `<w:p>${pPr}${runsXml}</w:p>`;
}

function markdownToDocxParagraphs(md = '', { linkRegistry, sceneSeparator = '* * *', suppressFirstIndent = false } = {}) {
  const lines = String(md || '').split(/\r?\n/);
  const paragraphs = [];
  let isFirstBodyPara = suppressFirstIndent;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // Scene divider
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(trimmed)) {
      paragraphs.push(
        renderDocxParagraph(renderDocxRun({ text: sceneSeparator }), { styleId: 'SceneBreak', align: 'center', noIndent: true })
      );
      isFirstBodyPara = true;
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (hMatch) {
      const lvl = Math.min(hMatch[1].length, 3);
      const runs = parseInlineRuns(hMatch[2], linkRegistry).map(renderDocxRun).join('');
      paragraphs.push(renderDocxParagraph(runs, { styleId: `Heading${lvl}`, noIndent: true }));
      isFirstBodyPara = true;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const qText = trimmed.replace(/^>\s?/, '');
      const runs = parseInlineRuns(qText, linkRegistry).map(renderDocxRun).join('');
      paragraphs.push(renderDocxParagraph(runs, { styleId: 'Quote', noIndent: true }));
      continue;
    }

    // Bullet list item
    const ulMatch = trimmed.match(/^[-*+]\s+(.*)$/);
    if (ulMatch) {
      const runs = renderDocxRun({ text: '•  ' }) + parseInlineRuns(ulMatch[1], linkRegistry).map(renderDocxRun).join('');
      paragraphs.push(renderDocxParagraph(runs, { styleId: 'ListItem', noIndent: true }));
      continue;
    }

    // Numbered list item
    const olMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
    if (olMatch) {
      const runs = renderDocxRun({ text: `${olMatch[1]}  ` }) + parseInlineRuns(olMatch[2], linkRegistry).map(renderDocxRun).join('');
      paragraphs.push(renderDocxParagraph(runs, { styleId: 'ListItem', noIndent: true }));
      continue;
    }

    // Normal body paragraph
    const runs = parseInlineRuns(raw, linkRegistry).map(renderDocxRun).join('');
    paragraphs.push(renderDocxParagraph(runs, { noIndent: isFirstBodyPara }));
    isFirstBodyPara = false;
  }

  return paragraphs.join('\n');
}

export function buildDocxArchive({ title, author, totalWords, items, options = {} }) {
  const safeTitle = title || 'Untitled Manuscript';
  const safeAuthor = author || 'Author';
  const fontName = options.fontFamily === 'sans-serif' ? 'Calibri' : 'Georgia';
  const fontSizeHalfPt = Math.round((Number(options.fontSizePt) || 12) * 2);
  const lineSpacing240 = Math.round((Number(options.lineSpacing) || 1.5) * 240);
  const marginTwips = Math.round((Number(options.marginCm) || 2.5) * 567); // 1 cm ≈ 567 twips
  const firstLineTwips = options.paragraphIndent ? 420 : 0; // ~0.75 cm / 1.5em
  const sceneSeparator = options.sceneSeparator || '* * *';
  const chapterPageBreak = options.chapterPageBreak !== false;

  const hyperlinks = [];
  const linkRegistry = {
    add(url) {
      const id = `rId${hyperlinks.length + 2}`; // rId1 is styles.xml
      hyperlinks.push({ id, url });
      return id;
    }
  };

  const bodyParts = [];

  if (options.includeTitlePage !== false) {
    bodyParts.push(renderDocxParagraph(renderDocxRun({ text: '' }), { noIndent: true }));
    bodyParts.push(renderDocxParagraph(renderDocxRun({ text: '' }), { noIndent: true }));
    bodyParts.push(renderDocxParagraph(renderDocxRun({ text: safeTitle, bold: true }), { styleId: 'BookTitle', align: 'center', noIndent: true }));
    bodyParts.push(renderDocxParagraph(renderDocxRun({ text: `By ${safeAuthor}` }), { styleId: 'BookAuthor', align: 'center', noIndent: true }));
    bodyParts.push(renderDocxParagraph(renderDocxRun({ text: `Approx. ${Number(totalWords || 0).toLocaleString('en-GB')} words`, italic: true }), { styleId: 'BookMeta', align: 'center', noIndent: true }));
    bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  }

  let seenFirstChapter = false;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];

    if (item.type === 'folder') {
      const styleId = item.depth === 0 ? 'Heading1' : (item.depth === 1 ? 'Heading2' : 'Heading3');
      const needsBreak = chapterPageBreak && seenFirstChapter;
      seenFirstChapter = true;
      bodyParts.push(
        renderDocxParagraph(renderDocxRun({ text: item.title || 'Untitled Chapter' }), {
          styleId,
          pageBreakBefore: needsBreak,
          align: item.depth === 0 ? 'center' : null,
          noIndent: true
        })
      );
    } else {
      seenFirstChapter = true;
      const paraXml = markdownToDocxParagraphs(item.content || '', {
        linkRegistry,
        sceneSeparator,
        suppressFirstIndent: true
      });
      if (paraXml) bodyParts.push(paraXml);

      if (i < items.length - 1 && items[i + 1].type === 'document') {
        bodyParts.push(
          renderDocxParagraph(renderDocxRun({ text: sceneSeparator }), {
            styleId: 'SceneBreak',
            align: 'center',
            noIndent: true
          })
        );
      }
    }
  }

  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const linkRelLines = hyperlinks
    .map(
      h => `  <Relationship Id="${escapeXml(h.id)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(h.url)}" TargetMode="External"/>`
    )
    .join('\n');

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
${linkRelLines}
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="${escapeXml(fontName)}" w:hAnsi="${escapeXml(fontName)}" w:cs="${escapeXml(fontName)}"/>
        <w:sz w:val="${fontSizeHalfPt}"/>
        <w:szCs w:val="${fontSizeHalfPt}"/>
        <w:color w:val="1A1A1A"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="160" w:line="${lineSpacing240}" w:lineRule="auto"/>
        <w:ind w:firstLine="${firstLineTwips}"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="BookTitle">
    <w:name w:val="Book Title"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:before="1440" w:after="240"/><w:ind w:firstLine="0"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="52"/><w:szCs w:val="52"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="BookAuthor">
    <w:name w:val="Book Author"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:after="240"/><w:ind w:firstLine="0"/></w:pPr>
    <w:rPr><w:sz w:val="30"/><w:szCs w:val="30"/><w:color w:val="4A4A4A"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="BookMeta">
    <w:name w:val="Book Meta"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:after="240"/><w:ind w:firstLine="0"/></w:pPr>
    <w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="666666"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="480" w:after="240"/><w:ind w:firstLine="0"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="360" w:after="180"/><w:ind w:firstLine="0"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="280" w:after="140"/><w:ind w:firstLine="0"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Quote">
    <w:name w:val="Quote"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:ind w:left="720" w:right="720" w:firstLine="0"/><w:spacing w:before="160" w:after="160"/></w:pPr>
    <w:rPr><w:i/><w:color w:val="444444"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="ListItem">
    <w:name w:val="List Item"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:ind w:left="480" w:firstLine="0"/><w:spacing w:after="100"/></w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="SceneBreak">
    <w:name w:val="Scene Break"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:before="260" w:after="260"/><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr>
    <w:rPr><w:color w:val="666666"/></w:rPr>
  </w:style>
</w:styles>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
${bodyParts.join('\n')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="${marginTwips}" w:right="${marginTwips}" w:bottom="${marginTwips}" w:left="${marginTwips}" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(safeTitle)}</dc:title>
  <dc:creator>${escapeXml(safeAuthor)}</dc:creator>
  <dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>
</cp:coreProperties>`;

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>Manuscript Studio</Application>
  <Words>${Math.max(0, Math.round(Number(totalWords) || 0))}</Words>
</Properties>`;

  return buildZipArchive([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'docProps/core.xml', data: coreXml },
    { name: 'docProps/app.xml', data: appXml },
    { name: 'word/styles.xml', data: stylesXml },
    { name: 'word/_rels/document.xml.rels', data: docRelsXml },
    { name: 'word/document.xml', data: documentXml }
  ]);
}

// -------------------------------------------------------------
// EPUB 3 E-Book (.epub) Generator
// -------------------------------------------------------------

function htmlToXhtmlFragment(html = '') {
  return stripInvalidXmlChars(html)
    .replace(/<br\s*>/gi, '<br/>')
    .replace(/<hr\s*>/gi, '<hr/>')
    .replace(/&nbsp;/g, '&#160;');
}

function wrapXhtmlPage(pageTitle, bodyHtml) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en-GB" lang="en-GB">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(pageTitle)}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

/**
 * Group flattened compilation items into EPUB chapter sections.
 */
function groupItemsIntoEpubChapters(items = [], fallbackTitle = 'Manuscript') {
  const chapters = [];
  let current = null;

  for (const item of items) {
    if (item.type === 'folder' && item.depth === 0) {
      current = {
        title: item.title || 'Untitled Chapter',
        items: [item]
      };
      chapters.push(current);
    } else {
      if (!current) {
        current = {
          title: item.type === 'folder' ? (item.title || fallbackTitle) : fallbackTitle,
          items: []
        };
        chapters.push(current);
      }
      current.items.push(item);
    }
  }

  return chapters.length > 0 ? chapters : [{ title: fallbackTitle, items: [] }];
}

export function buildEpubArchive({ title, author, totalWords, items, options = {} }) {
  const safeTitle = title || 'Untitled Manuscript';
  const safeAuthor = author || 'Author';
  const sceneSeparator = options.sceneSeparator || '* * *';
  const bookId = `urn:manuscript-studio:${Date.now()}`;
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const fontStack = options.fontFamily === 'sans-serif'
    ? 'Helvetica, Arial, sans-serif'
    : 'Georgia, "Times New Roman", serif';

  const epubCss = `body {
  font-family: ${fontStack};
  line-height: ${Number(options.lineSpacing) || 1.6};
  color: #1a1a1a;
  margin: 0;
  padding: 0;
}
.title-page {
  text-align: center;
  margin-top: 20%;
}
.book-title {
  font-size: 2em;
  margin-bottom: 0.4em;
}
.book-author {
  font-size: 1.2em;
  color: #444;
  margin-bottom: 1.5em;
}
.book-meta {
  font-size: 0.9em;
  color: #666;
}
h1, h2, h3 {
  line-height: 1.3;
  margin-top: 1.4em;
  margin-bottom: 0.6em;
  page-break-after: avoid;
}
h1.chapter-title {
  text-align: center;
  margin-bottom: 1.2em;
}
p {
  margin: 0 0 0.9em 0;
  text-indent: ${options.paragraphIndent ? '1.5em' : '0'};
}
h1 + p, h2 + p, h3 + p, .scene-break + p, .chapter-header + .scene-block > p:first-child {
  text-indent: 0;
}
.scene-break {
  text-align: center;
  letter-spacing: 0.35em;
  margin: 1.6em 0;
  color: #666;
}
blockquote {
  margin: 1.2em 1.5em;
  font-style: italic;
}
`;

  const entries = [
    // EPUB 3 requires "mimetype" as the very first, uncompressed entry with no trailing newline
    { name: 'mimetype', data: 'application/epub+zip' },
    {
      name: 'META-INF/container.xml',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
    },
    { name: 'OEBPS/styles.css', data: epubCss }
  ];

  const spineItems = [];
  const navEntries = [];

  if (options.includeTitlePage !== false) {
    const titleHtml = `<section class="title-page">
  <h1 class="book-title">${escapeXml(safeTitle)}</h1>
  <p class="book-author">By ${escapeXml(safeAuthor)}</p>
  <p class="book-meta">Approx. ${Number(totalWords || 0).toLocaleString('en-GB')} words</p>
</section>`;
    entries.push({ name: 'OEBPS/title.xhtml', data: wrapXhtmlPage(safeTitle, titleHtml) });
    spineItems.push({ id: 'titlepage', href: 'title.xhtml' });
    navEntries.push({ title: safeTitle, href: 'title.xhtml' });
  }

  const chapters = groupItemsIntoEpubChapters(items, safeTitle);
  chapters.forEach((chapter, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    const href = `chapter-${num}.xhtml`;
    const id = `chap-${num}`;

    const parts = [];
    for (let i = 0; i < chapter.items.length; i++) {
      const it = chapter.items[i];
      if (it.type === 'folder') {
        const tag = it.depth === 0 ? 'h1' : (it.depth === 1 ? 'h2' : 'h3');
        const cls = it.depth === 0 ? ' class="chapter-title"' : '';
        parts.push(`<div class="chapter-header"><${tag}${cls}>${escapeXml(it.title || 'Untitled')}</${tag}></div>`);
      } else {
        const xhtmlBody = htmlToXhtmlFragment(markdownToHtml(it.content || ''));
        parts.push(`<div class="scene-block">${xhtmlBody}</div>`);
        if (i < chapter.items.length - 1 && chapter.items[i + 1].type === 'document') {
          parts.push(`<div class="scene-break">${escapeXml(sceneSeparator)}</div>`);
        }
      }
    }

    entries.push({
      name: `OEBPS/${href}`,
      data: wrapXhtmlPage(chapter.title, parts.join('\n'))
    });
    spineItems.push({ id, href });
    navEntries.push({ title: chapter.title, href });
  });

  // EPUB 3 Navigation Document (nav.xhtml)
  const navListItems = navEntries
    .map(n => `      <li><a href="${escapeXml(n.href)}">${escapeXml(n.title)}</a></li>`)
    .join('\n');

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en-GB" lang="en-GB">
<head>
  <meta charset="UTF-8"/>
  <title>Table of Contents</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Contents</h1>
    <ol>
${navListItems}
    </ol>
  </nav>
</body>
</html>`;
  entries.push({ name: 'OEBPS/nav.xhtml', data: navXhtml });

  // EPUB 2 NCX for legacy e-reader compatibility
  const ncxPoints = navEntries
    .map(
      (n, idx) => `    <navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}">
      <navLabel><text>${escapeXml(n.title)}</text></navLabel>
      <content src="${escapeXml(n.href)}"/>
    </navPoint>`
    )
    .join('\n');

  const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(bookId)}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(safeTitle)}</text></docTitle>
  <navMap>
${ncxPoints}
  </navMap>
</ncx>`;
  entries.push({ name: 'OEBPS/toc.ncx', data: tocNcx });

  // OPF Package Document
  const manifestChapters = spineItems
    .map(s => `    <item id="${escapeXml(s.id)}" href="${escapeXml(s.href)}" media-type="application/xhtml+xml"/>`)
    .join('\n');
  const spineRefs = spineItems
    .map(s => `    <itemref idref="${escapeXml(s.id)}"/>`)
    .join('\n');

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="en-GB">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${escapeXml(bookId)}</dc:identifier>
    <dc:title>${escapeXml(safeTitle)}</dc:title>
    <dc:creator>${escapeXml(safeAuthor)}</dc:creator>
    <dc:language>en-GB</dc:language>
    <meta property="dcterms:modified">${nowIso}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="styles.css" media-type="text/css"/>
${manifestChapters}
  </manifest>
  <spine toc="ncx">
${spineRefs}
  </spine>
</package>`;
  entries.push({ name: 'OEBPS/content.opf', data: contentOpf });

  return buildZipArchive(entries);
}
