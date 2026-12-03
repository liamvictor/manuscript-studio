/**
 * importer.js - File and Manuscript Importers
 * Supports Markdown (.md), Plain Text (.txt), Manuscript Studio Folders, Scrivener Projects (.scriv), and JSON Backup archives.
 */

import { createProject, createItem, saveItem } from './db.js';
import { buildTreesFromRemoteFiles, prettifySegmentTitle } from './github-sync.js';

// -------------------------------------------------------------
// Markdown / Plain Text Split Importer
// -------------------------------------------------------------

export function parseMarkdownToTree(text, filename = 'Imported Manuscript') {
  const lines = text.split(/\r?\n/);
  const nodes = [];

  // Detect whether file has # or ## or separator markers
  let currentChapter = null;
  let currentScene = null;
  let unassignedBuffer = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Check Chapter Heading (# Chapter ... or # Title)
    const h1Match = trimmed.match(/^#\s+(.+)$/);
    // Explicit "Chapter X" marker check
    const chapMarkerMatch = trimmed.match(/^(?:Chapter|Part)\s+([0-9IVXLCDM]+(?::\s*.*|\s*.*)?)$/i);

    if (h1Match || (chapMarkerMatch && !currentChapter)) {
      const title = h1Match ? h1Match[1] : trimmed;
      currentChapter = {
        title,
        type: 'folder',
        children: []
      };
      nodes.push(currentChapter);
      currentScene = null;
      continue;
    }

    // Check Section / Scene Heading (## Scene ... or ### ...)
    const h2Match = trimmed.match(/^#{2,3}\s+(.+)$/);
    // Scene divider marker check (*** or ---)
    const isDivider = /^(\*{3,}|-{3,})$/.test(trimmed);

    if (h2Match) {
      const title = h2Match[1];
      currentScene = {
        title,
        type: 'document',
        content: `# ${title}\n\n`
      };

      if (!currentChapter) {
        currentChapter = {
          title: filename.replace(/\.(md|txt)$/i, ''),
          type: 'folder',
          children: []
        };
        nodes.push(currentChapter);
      }
      currentChapter.children.push(currentScene);
      continue;
    }

    if (isDivider && currentChapter) {
      // Start a new scene under this chapter
      const sceneIndex = (currentChapter.children.length + 1);
      currentScene = {
        title: `Scene ${sceneIndex}`,
        type: 'document',
        content: ''
      };
      currentChapter.children.push(currentScene);
      continue;
    }

    // Append body line
    if (!trimmed) {
      if (currentScene) currentScene.content += '\n';
      continue;
    }

    if (currentScene) {
      currentScene.content += rawLine + '\n';
    } else if (currentChapter) {
      // If text exists directly in chapter before scene, create Scene 1
      currentScene = {
        title: `${currentChapter.title} - Scene 1`,
        type: 'document',
        content: rawLine + '\n'
      };
      currentChapter.children.push(currentScene);
    } else {
      unassignedBuffer.push(rawLine);
    }
  }

  // If no structure was detected, create single document
  if (nodes.length === 0) {
    return [{
      title: filename.replace(/\.(md|txt)$/i, ''),
      type: 'document',
      content: text
    }];
  }

  // If preamble was present before first chapter
  if (unassignedBuffer.length > 0 && unassignedBuffer.join('').trim()) {
    nodes.unshift({
      title: 'Front Matter',
      type: 'document',
      content: unassignedBuffer.join('\n').trim()
    });
  }

  return nodes;
}

/**
 * Persist parsed nodes into an active project's Manuscript folder
 */
export async function insertParsedTreeIntoProject(projectId, rootType, parentId, nodes) {
  for (let idx = 0; idx < nodes.length; idx++) {
    const node = nodes[idx];
    const created = await createItem({
      projectId,
      parentId,
      rootType,
      type: node.type,
      title: node.title,
      content: node.content || '',
      synopsis: node.synopsis || '',
      sortOrder: idx
    });

    if (node.status && node.status !== 'Draft') {
      created.status = node.status;
      await saveItem(created);
    }

    if (node.children && node.children.length > 0) {
      await insertParsedTreeIntoProject(projectId, rootType, created.id, node.children);
    }
  }
}

// -------------------------------------------------------------
// Scrivener (.scriv) Parser
// -------------------------------------------------------------

/**
 * Lightweight RTF to Plain Text / Markdown converter
 * Strips font tables, styles, and control codes; decodes escaped unicode and hex bytes
 */
export function rtfToMarkdown(rtf = '') {
  if (!rtf || typeof rtf !== 'string') return '';
  if (!rtf.startsWith('{\\rtf')) {
    // If not valid RTF, return as-is
    return rtf;
  }

  // Remove header structures (font tables, colortbl, stylesheet, info)
  let clean = rtf
    .replace(/\{\\fonttbl[\s\S]*?\}/g, '')
    .replace(/\{\\colortbl[\s\S]*?\}/g, '')
    .replace(/\{\\stylesheet[\s\S]*?\}/g, '')
    .replace(/\{\\info[\s\S]*?\}/g, '')
    .replace(/\{\\\*\\[\s\S]*?\}/g, '');

  // Decode Unicode escapes \uN?
  clean = clean.replace(/\\u(-?\d+)\??/g, (_, code) => {
    const c = parseInt(code, 10);
    return String.fromCharCode(c < 0 ? c + 65536 : c);
  });

  // Decode Hex escapes \'xx
  clean = clean.replace(/\\\'([0-9a-fA-F]{2})/g, (_, hex) => {
    return String.fromCharCode(parseInt(hex, 16));
  });

  // Convert line breaks and paragraph markers
  clean = clean.replace(/\\par(?:\s+)?/g, '\n\n');
  clean = clean.replace(/\\line(?:\s+)?/g, '\n');
  clean = clean.replace(/\\tab(?:\s+)?/g, '    ');

  // Strip remaining control words \b, \i, \fs24, etc.
  clean = clean.replace(/\\[a-zA-Z]+-?\d*(?:\s+)?/g, '');

  // Strip braces { and }
  clean = clean.replace(/[{}]/g, '');

  // Clean redundant whitespace
  clean = clean
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return clean;
}

/**
 * Parses a .scriv folder structure (FileList or Map of paths to files)
 * Looks for project.scrivx and associated Files/Data content files
 */
export async function parseScrivenerFiles(fileMap) {
  // Find .scrivx manifest
  let scrivxPath = null;
  let scrivxXml = null;

  for (const [path, fileObj] of fileMap.entries()) {
    if (path.endsWith('.scrivx')) {
      scrivxPath = path;
      scrivxXml = await fileObj.text();
      break;
    }
  }

  if (!scrivxXml) {
    throw new Error('Invalid Scrivener project: missing .scrivx manifest.');
  }

  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(scrivxXml, 'text/xml');

  // Extract Project Title
  let projectTitle = 'Scrivener Project';
  const titleNode = xmlDoc.querySelector('ProjectTitle');
  if (titleNode && titleNode.textContent) {
    projectTitle = titleNode.textContent.trim();
  } else if (scrivxPath) {
    const parts = scrivxPath.split('/');
    projectTitle = parts[0].replace(/\.scriv$/i, '');
  }

  const binderNode = xmlDoc.querySelector('Binder');
  if (!binderNode) {
    throw new Error('Invalid Scrivener project: missing <Binder> tree in manifest.');
  }

  // Parse binder items
  const binderItems = Array.from(binderNode.children);
  const manuscriptItems = [];
  const researchItems = [];

  for (const item of binderItems) {
    const type = item.getAttribute('Type');
    const title = item.querySelector(':scope > Title')?.textContent || 'Untitled';

    if (type === 'DraftFolder') {
      const children = await parseScrivenerChildren(item, fileMap);
      manuscriptItems.push(...children);
    } else if (type === 'ResearchFolder') {
      const children = await parseScrivenerChildren(item, fileMap);
      researchItems.push(...children);
    }
  }

  return {
    title: projectTitle,
    manuscriptItems,
    researchItems
  };
}

async function parseScrivenerChildren(parentElem, fileMap) {
  const result = [];
  const childrenContainer = parentElem.querySelector(':scope > Children');
  if (!childrenContainer) return result;

  const childItems = Array.from(childrenContainer.children);

  for (const item of childItems) {
    const id = item.getAttribute('ID') || item.getAttribute('UUID');
    const type = item.getAttribute('Type'); // 'Folder' or 'Text'
    const title = item.querySelector(':scope > Title')?.textContent || 'Untitled';

    let content = '';
    // Look up file in Files/Data/{id}/content.rtf or content.txt
    if (id) {
      content = await findScrivenerContent(id, fileMap);
    }

    const node = {
      title,
      type: (type === 'Folder' || item.querySelector(':scope > Children')) ? 'folder' : 'document',
      content,
      children: []
    };

    if (node.type === 'folder') {
      node.children = await parseScrivenerChildren(item, fileMap);
    }

    result.push(node);
  }

  return result;
}

async function findScrivenerContent(id, fileMap) {
  // Check known patterns: Files/Data/{id}/content.rtf, content.txt, or Files/Docs/{id}.rtf
  for (const [path, fileObj] of fileMap.entries()) {
    const lower = path.toLowerCase();
    if (lower.includes(`/data/${id.toLowerCase()}/content.`) ||
        lower.includes(`/docs/${id.toLowerCase()}.`)) {
      const rawText = await fileObj.text();
      if (lower.endsWith('.rtf')) {
        return rtfToMarkdown(rawText);
      }
      return rawText;
    }
  }
  return '';
}

// -------------------------------------------------------------
// Manuscript Studio Folder Importer (Manuscript/, Reference/, manuscript.json)
// -------------------------------------------------------------

async function readFileMapValue(fileOrText) {
  if (typeof fileOrText === 'string') return fileOrText;
  if (fileOrText && typeof fileOrText.text === 'function') {
    return await fileOrText.text();
  }
  return '';
}

/**
 * Parses a Manuscript Studio folder structure (Map of relative paths -> File or string).
 * Works with webkitdirectory uploads (e.g. "croneri-services/Manuscript/...") as well as
 * root-relative paths ("Manuscript/..."). Honours manuscript.json folder titles & metadata.
 */
export async function parseManuscriptFolderFiles(fileMap) {
  const normalisedEntries = [];
  for (const [rawPath, fileObj] of fileMap.entries()) {
    const cleanPath = String(rawPath || '')
      .replace(/\\/g, '/')
      .replace(/^\.\/+/, '')
      .replace(/^\/+/, '');
    if (!cleanPath) continue;
    normalisedEntries.push({ path: cleanPath, fileObj });
  }

  // Locate the shallowest base prefix containing Manuscript/, Reference/, Research/, or manuscript.json
  let basePrefix = null;
  let bestDepth = Infinity;

  for (const { path } of normalisedEntries) {
    const parts = path.split('/');
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      const isRootMarker =
        (seg === 'Manuscript' && i < parts.length - 1) ||
        (seg === 'Reference' && i < parts.length - 1) ||
        (seg === 'Research' && i < parts.length - 1) ||
        (seg === 'manuscript.json' && i === parts.length - 1);

      if (isRootMarker && i < bestDepth) {
        bestDepth = i;
        basePrefix = i > 0 ? parts.slice(0, i).join('/') + '/' : '';
      }
    }
  }

  if (basePrefix === null) {
    throw new Error('Selected folder does not contain a Manuscript/ or Reference/ directory.');
  }

  let manifest = null;
  const mdEntries = [];

  for (const { path, fileObj } of normalisedEntries) {
    if (basePrefix && !path.startsWith(basePrefix)) continue;
    const relPath = basePrefix ? path.slice(basePrefix.length) : path;
    const segments = relPath.split('/');

    // Ignore hidden files and hidden directories (e.g. .git, .DS_Store)
    if (segments.some(s => s.startsWith('.'))) continue;

    if (relPath === 'manuscript.json') {
      try {
        const rawJson = await readFileMapValue(fileObj);
        const parsed = JSON.parse(rawJson);
        if (parsed && typeof parsed === 'object') {
          manifest = parsed;
        }
      } catch (e) {
        console.warn('Could not parse manuscript.json during folder import:', e);
      }
      continue;
    }

    const top = segments[0];
    const fileName = segments[segments.length - 1];
    if (
      segments.length >= 2 &&
      (top === 'Manuscript' || top === 'Reference' || top === 'Research') &&
      fileName.toLowerCase().endsWith('.md') &&
      fileName.toLowerCase() !== 'readme.md'
    ) {
      const normalisedRelPath = top === 'Research'
        ? `Reference/${segments.slice(1).join('/')}`
        : relPath;
      const content = await readFileMapValue(fileObj);
      mdEntries.push({ relPath: normalisedRelPath, content });
    }
  }

  if (mdEntries.length === 0) {
    throw new Error('No Markdown (.md) files were found under Manuscript/ or Reference/ in the selected folder.');
  }

  const trees = buildTreesFromRemoteFiles(mdEntries, manifest);
  const folderName = basePrefix
    ? basePrefix.replace(/\/+$/, '').split('/').pop()
    : 'Imported Folder';

  return {
    title: manifest?.title || prettifySegmentTitle(folderName),
    author: manifest?.author || 'Author',
    settings: manifest?.settings || {},
    manuscriptItems: trees.manuscript,
    referenceItems: trees.reference,
    fileCount: mdEntries.length,
    manifestApplied: Boolean(manifest)
  };
}

/**
 * Create a new project in IndexedDB from a Manuscript Studio folder Map
 */
export async function importManuscriptFolderAsProject(fileMap) {
  const parsed = await parseManuscriptFolderFiles(fileMap);

  const newProj = await createProject({
    title: parsed.title,
    author: parsed.author,
    settings: parsed.settings
  });

  if (parsed.manuscriptItems.length > 0) {
    await insertParsedTreeIntoProject(newProj.id, 'manuscript', null, parsed.manuscriptItems);
  }
  if (parsed.referenceItems.length > 0) {
    await insertParsedTreeIntoProject(newProj.id, 'reference', null, parsed.referenceItems);
  }

  return {
    project: newProj,
    fileCount: parsed.fileCount,
    manifestApplied: parsed.manifestApplied
  };
}

/**
 * Import full JSON project backup
 */
export async function exportProjectToJson(projectId) {
  const { getProject, getItemsByProject } = await import('./db.js');
  const project = await getProject(projectId);
  const items = await getItemsByProject(projectId);

  const backupData = {
    version: 1,
    exported_at: new Date().toISOString(),
    project,
    items
  };

  const jsonStr = JSON.stringify(backupData, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = `${project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-backup.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function importProjectFromJson(jsonString) {
  const data = JSON.parse(jsonString);
  if (!data.project || !data.items) {
    if (data && typeof data === 'object' && data.formatVersion && data.folders) {
      throw new Error('This is a manuscript.json folder manifest, not a full JSON backup archive. Use "Import Manuscript Studio Folder" above and select the whole project folder (or use Link Local Folder → Pull from Disk).');
    }
    throw new Error('Invalid project backup file format.');
  }

  const origId = data.project.id;
  const newProjectId = `proj_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

  // Create project
  const newProj = await createProject({
    id: newProjectId,
    title: `${data.project.title} (Restored)`,
    author: data.project.author || 'Author',
    settings: data.project.settings || {}
  });

  // Mapping old IDs to new IDs
  const idMap = new Map();
  idMap.set(origId, newProjectId);
  idMap.set(null, null);

  for (const item of data.items) {
    const newId = `item_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    idMap.set(item.id, newId);
  }

  const normaliseRootType = (root) => {
    if (root === 'research') return 'reference';
    if (root === 'trash') return 'rubbish';
    return root || 'manuscript';
  };

  for (const item of data.items) {
    await saveItem({
      ...item,
      id: idMap.get(item.id),
      project_id: newProjectId,
      parent_id: idMap.get(item.parent_id) || null,
      root_type: normaliseRootType(item.root_type),
      previous_root: item.previous_root ? normaliseRootType(item.previous_root) : undefined,
      updated_at: Date.now()
    });
  }

  return newProj;
}
