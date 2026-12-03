/**
 * fs-sync.js - Local Folder Synchronisation via File System Access API
 * Mirrors the active project into clean, numbered Markdown files ideal for Git.
 */

import {
  getItemsByProject,
  saveDirectoryHandle,
  getDirectoryHandle,
  saveItem,
  createItem,
  deleteItemPermanently,
  updateProject
} from './db.js';

export function isFileSystemAccessSupported() {
  return typeof window.showDirectoryPicker === 'function';
}

/**
 * Clean slugify for folder and file names
 */
export function slugify(text = '') {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/['’]/g, '') // remove apostrophes
    .replace(/[^a-z0-9]+/g, '-') // replace non-alphanumeric with hyphens
    .replace(/^-+|-+$/g, '') // trim hyphens
    || 'untitled';
}

function padIndex(index) {
  const num = index + 1;
  return num < 10 ? `0${num}` : `${num}`;
}

export function prettifySegmentTitle(segment = '') {
  return segment
    .replace(/^\d+-/, '')
    .replace(/\.md$/i, '')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim() || 'Untitled';
}

export function formatDiskFrontMatter(item) {
  let out = '';
  if (item.title || item.synopsis || item.status) {
    out += `---\n`;
    if (item.title) out += `title: "${String(item.title).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"\n`;
    if (item.status) out += `status: "${String(item.status).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"\n`;
    if (item.synopsis) out += `synopsis: "${String(item.synopsis).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"\n`;
    out += `---\n\n`;
  }
  out += (item.content || '');
  return out;
}

export function parseDiskFrontMatter(rawText = '', fallbackTitle = 'Untitled') {
  let content = rawText;
  let title = fallbackTitle;
  let synopsis = '';
  let status = 'Draft';

  const fmMatch = rawText.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    content = fmMatch[2].replace(/^\r?\n/, '').trim();
    const unescapeQuoted = (s) => s.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    const fmLines = fmMatch[1].split(/\r?\n/);
    for (const line of fmLines) {
      const tMatch = line.match(/^title:\s*"(.*)"\s*$/);
      if (tMatch) title = unescapeQuoted(tMatch[1]);
      const sMatch = line.match(/^status:\s*"(.*)"\s*$/);
      if (sMatch) status = unescapeQuoted(sMatch[1]);
      const synMatch = line.match(/^synopsis:\s*"(.*)"\s*$/);
      if (synMatch) synopsis = unescapeQuoted(synMatch[1]);
    }
  }

  return { title, status, synopsis, content };
}

/**
 * Build a manuscript.json manifest object matching Direct GitHub Sync format
 */
export function buildDiskManifest(project, items) {
  const folderTitles = {};

  function collectBranch(branchItems, parentId, dirPrefix) {
    const children = branchItems
      .filter(i => i.parent_id === parentId)
      .sort((a, b) => a.sort_order - b.sort_order);

    for (let idx = 0; idx < children.length; idx++) {
      const item = children[idx];
      if (item.type === 'folder') {
        const folderRelPath = `${dirPrefix}/${padIndex(idx)}-${slugify(item.title)}`;
        folderTitles[folderRelPath] = item.title;
        collectBranch(branchItems, item.id, folderRelPath);
      }
    }
  }

  collectBranch(items.filter(i => i.root_type === 'manuscript'), null, 'Manuscript');
  collectBranch(items.filter(i => i.root_type === 'reference'), null, 'Reference');

  return {
    formatVersion: 1,
    title: project.title || 'Untitled Project',
    author: project.author || 'Author',
    settings: project.settings || {},
    folders: folderTitles
  };
}

/**
 * Read optional manuscript.json manifest from a linked directory
 */
export async function readDiskManifest(dirHandle) {
  try {
    const manifestHandle = await dirHandle.getFileHandle('manuscript.json');
    const file = await manifestHandle.getFile();
    const text = await file.text();
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function countDirectoryContent(dirHandle) {
  let files = 0;
  let folders = 0;
  for await (const [name, handle] of dirHandle.entries()) {
    if (name.startsWith('.')) continue;
    if (handle.kind === 'directory') {
      folders++;
      const sub = await countDirectoryContent(handle);
      files += sub.files;
      folders += sub.folders;
    } else if (handle.kind === 'file' && name.toLowerCase().endsWith('.md') && name.toLowerCase() !== 'readme.md') {
      files++;
    }
  }
  return { files, folders };
}

/**
 * Non-destructively inspect a directory handle to see if it already contains
 * Manuscript Studio content (Manuscript/, Reference/, Research/, or manuscript.json)
 */
export async function inspectDirectoryForManuscript(dirHandle) {
  const manifest = await readDiskManifest(dirHandle);
  let manuscriptCounts = { files: 0, folders: 0 };
  let referenceCounts = { files: 0, folders: 0 };

  try {
    const msDir = await dirHandle.getDirectoryHandle('Manuscript');
    manuscriptCounts = await countDirectoryContent(msDir);
  } catch {
    // Manuscript directory does not exist yet
  }

  try {
    const refDir = await dirHandle.getDirectoryHandle('Reference');
    referenceCounts = await countDirectoryContent(refDir);
  } catch {
    try {
      const legacyDir = await dirHandle.getDirectoryHandle('Research');
      referenceCounts = await countDirectoryContent(legacyDir);
    } catch {
      // Reference directory does not exist yet
    }
  }

  const totalFiles = manuscriptCounts.files + referenceCounts.files;
  const totalFolders = manuscriptCounts.folders + referenceCounts.folders;
  const hasManifest = Boolean(manifest);
  const hasExistingContent = hasManifest || totalFiles > 0 || totalFolders > 0;

  return {
    hasExistingContent,
    hasManifest,
    manifestTitle: manifest?.title || null,
    manuscriptFiles: manuscriptCounts.files,
    referenceFiles: referenceCounts.files,
    totalFiles,
    totalFolders
  };
}

/**
 * Ask user to select directory and save handle
 */
export async function pickAndLinkDirectory(projectId) {
  if (!isFileSystemAccessSupported()) {
    throw new Error('The File System Access API is not supported in this browser. Please use Chrome, Edge, or a Chromium-based browser for direct folder sync, or use the Export/Import features.');
  }

  const dirHandle = await window.showDirectoryPicker({
    mode: 'readwrite'
  });

  // Verify permission
  const hasPerm = await verifyPermission(dirHandle, true);
  if (!hasPerm) {
    throw new Error('Permission to write to the selected directory was denied.');
  }

  await saveDirectoryHandle(projectId, dirHandle);
  return dirHandle;
}

export async function verifyPermission(fileHandle, readWrite = true) {
  const options = {};
  if (readWrite) {
    options.mode = 'readwrite';
  }
  if ((await fileHandle.queryPermission(options)) === 'granted') {
    return true;
  }
  if ((await fileHandle.requestPermission(options)) === 'granted') {
    return true;
  }
  return false;
}

/**
 * Write project tree + manuscript.json + README.md to a directory handle
 */
export async function writeProjectToDirectoryHandle(dirHandle, project, items, onProgress = null) {
  // Separate Manuscript and Reference items (exclude Rubbish from disk)
  const manuscriptItems = items.filter(i => i.root_type === 'manuscript');
  const referenceItems = items.filter(i => i.root_type === 'reference');

  if (onProgress) onProgress('Synchronising Manuscript…');
  const manuscriptDir = await dirHandle.getDirectoryHandle('Manuscript', { create: true });
  await syncDirectoryBranch(manuscriptDir, manuscriptItems, null);

  if (onProgress) onProgress('Synchronising Reference…');
  const referenceDir = await dirHandle.getDirectoryHandle('Reference', { create: true });
  await syncDirectoryBranch(referenceDir, referenceItems, null);

  // Write manuscript.json manifest so exact folder titles & metadata survive sync
  try {
    const manifest = buildDiskManifest(project, items);
    const manifestFile = await dirHandle.getFileHandle('manuscript.json', { create: true });
    const writable = await manifestFile.createWritable();
    await writable.write(JSON.stringify(manifest, null, 2) + '\n');
    await writable.close();
  } catch (e) {
    console.warn('Could not write manuscript.json', e);
  }

  // Write a top-level README.md metadata file
  try {
    const readmeFile = await dirHandle.getFileHandle('README.md', { create: true });
    const writable = await readmeFile.createWritable();
    const readmeContent = `# ${project.title}\n\n*Author: ${project.author || 'Author'}*\n*Last synchronised: ${new Date().toLocaleString('en-GB')}*\n\nThis manuscript repository is automatically synchronised with your personal writing studio. Content is stored in standard Markdown.\n`;
    await writable.write(readmeContent);
    await writable.close();
  } catch (e) {
    console.warn('Could not write README.md', e);
  }
}

/**
 * Push entire project tree to the linked directory
 */
export async function pushProjectToDisk(project, onProgress = null) {
  const dirHandle = await getDirectoryHandle(project.id);
  if (!dirHandle) return { success: false, reason: 'No directory linked' };

  const hasPerm = await verifyPermission(dirHandle, true);
  if (!hasPerm) {
    return { success: false, reason: 'Directory permission not granted' };
  }

  const items = await getItemsByProject(project.id);
  await writeProjectToDirectoryHandle(dirHandle, project, items, onProgress);

  if (onProgress) onProgress('Synchronisation complete');
  return { success: true };
}

/**
 * Recursively sync a branch of the tree to directory
 */
async function syncDirectoryBranch(parentDirHandle, allItems, parentId) {
  const children = allItems
    .filter(i => i.parent_id === parentId)
    .sort((a, b) => a.sort_order - b.sort_order);

  // Collect expected names to clean up deleted/renamed files
  const expectedNames = new Set();

  for (let idx = 0; idx < children.length; idx++) {
    const item = children[idx];
    const prefix = padIndex(idx);
    const slug = slugify(item.title);

    if (item.type === 'folder') {
      const folderName = `${prefix}-${slug}`;
      expectedNames.add(folderName);
      const subDir = await parentDirHandle.getDirectoryHandle(folderName, { create: true });
      await syncDirectoryBranch(subDir, allItems, item.id);
    } else {
      const fileName = `${prefix}-${slug}.md`;
      expectedNames.add(fileName);
      const fileHandle = await parentDirHandle.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(formatDiskFrontMatter(item));
      await writable.close();
    }
  }

  // Remove obsolete files / folders that no longer exist in this branch
  try {
    for await (const [name, handle] of parentDirHandle.entries()) {
      if (!expectedNames.has(name) && name !== 'README.md' && !name.startsWith('.')) {
        await parentDirHandle.removeEntry(name, { recursive: handle.kind === 'directory' });
      }
    }
  } catch (e) {
    // Some browsers or FS types may restrict directory listing/removal; fail gracefully
    console.warn('Clean-up scan warning:', e);
  }
}

async function readBranchFromDirectory(dirHandle, relPrefix, folderTitles, counts) {
  const entries = [];
  for await (const [name, handle] of dirHandle.entries()) {
    entries.push({ name, handle });
  }

  // Sort entries naturally (e.g. 01-..., 02-..., 10-...)
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const nodes = [];
  for (const { name, handle } of entries) {
    if (name.startsWith('.')) continue;

    if (handle.kind === 'directory') {
      const relPath = `${relPrefix}/${name}`;
      const exactTitle = folderTitles[relPath] || prettifySegmentTitle(name);
      counts.folders++;
      const children = await readBranchFromDirectory(handle, relPath, folderTitles, counts);
      nodes.push({
        type: 'folder',
        title: exactTitle,
        status: 'Draft',
        synopsis: '',
        content: '',
        children
      });
    } else if (handle.kind === 'file' && name.toLowerCase().endsWith('.md') && name.toLowerCase() !== 'readme.md') {
      const file = await handle.getFile();
      const text = await file.text();
      const parsed = parseDiskFrontMatter(text, prettifySegmentTitle(name));
      counts.files++;
      nodes.push({
        type: 'document',
        title: parsed.title,
        status: parsed.status,
        synopsis: parsed.synopsis,
        content: parsed.content,
        children: []
      });
    }
  }

  return nodes;
}

/**
 * Read Manuscript/, Reference/ (or Research/), and optional manuscript.json
 * from a directory handle into pure tree structures.
 */
export async function readTreesFromDirectory(dirHandle) {
  const manifest = await readDiskManifest(dirHandle);
  const folderTitles = (manifest && manifest.folders) || {};
  const counts = { files: 0, folders: 0 };

  let manuscript = [];
  let reference = [];

  try {
    const manuscriptDir = await dirHandle.getDirectoryHandle('Manuscript');
    manuscript = await readBranchFromDirectory(manuscriptDir, 'Manuscript', folderTitles, counts);
  } catch (e) {
    console.warn('Manuscript directory not found or unreadable on disk', e);
  }

  try {
    const referenceDir = await dirHandle.getDirectoryHandle('Reference');
    reference = await readBranchFromDirectory(referenceDir, 'Reference', folderTitles, counts);
  } catch {
    try {
      const legacyDir = await dirHandle.getDirectoryHandle('Research');
      reference = await readBranchFromDirectory(legacyDir, 'Reference', folderTitles, counts);
    } catch (legacyErr) {
      console.warn('Reference directory not found or unreadable on disk', legacyErr);
    }
  }

  return {
    manifest,
    manuscript,
    reference,
    fileCount: counts.files,
    folderCount: counts.folders
  };
}

/**
 * Pull / Reload changes from disk into IndexedDB
 * Reads files recursively (honouring manuscript.json folder titles),
 * replacing Manuscript & Reference cleanly while keeping Rubbish untouched.
 */
export async function pullProjectFromDisk(project, onProgress = null) {
  const dirHandle = await getDirectoryHandle(project.id);
  if (!dirHandle) return { success: false, reason: 'No directory linked' };

  const hasPerm = await verifyPermission(dirHandle, false);
  if (!hasPerm) {
    return { success: false, reason: 'Directory read permission not granted' };
  }

  if (onProgress) onProgress('Reading files from disk…');
  const pulled = await readTreesFromDirectory(dirHandle);

  if (pulled.fileCount === 0 && pulled.folderCount === 0) {
    return {
      success: false,
      reason: 'No Manuscript or Reference files were found in the linked folder.'
    };
  }

  // Replace existing Manuscript and Reference items (keep Rubbish untouched)
  const existingItems = await getItemsByProject(project.id);
  const rootItemsToRemove = existingItems.filter(
    i => (i.root_type === 'manuscript' || i.root_type === 'reference') && i.parent_id === null
  );
  for (const item of rootItemsToRemove) {
    await deleteItemPermanently(item.id);
  }
  const remaining = await getItemsByProject(project.id);
  for (const item of remaining) {
    if (item.root_type === 'manuscript' || item.root_type === 'reference') {
      await deleteItemPermanently(item.id);
    }
  }

  async function insertNodes(rootType, parentId, nodes) {
    for (let idx = 0; idx < nodes.length; idx++) {
      const node = nodes[idx];
      const created = await createItem({
        projectId: project.id,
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
      if (node.type === 'folder' && node.children?.length) {
        await insertNodes(rootType, created.id, node.children);
      }
    }
  }

  await insertNodes('manuscript', null, pulled.manuscript);
  await insertNodes('reference', null, pulled.reference);

  // Update project title/author/settings if manifest provided them
  if (pulled.manifest && (pulled.manifest.title || pulled.manifest.author || pulled.manifest.settings)) {
    const updatedProj = {
      ...project,
      title: pulled.manifest.title || project.title,
      author: pulled.manifest.author || project.author,
      settings: pulled.manifest.settings
        ? { ...(project.settings || {}), ...pulled.manifest.settings }
        : project.settings
    };
    await updateProject(updatedProj);
  }

  if (onProgress) onProgress('Disk pull complete');
  return {
    success: true,
    fileCount: pulled.fileCount,
    folderCount: pulled.folderCount,
    manifestApplied: Boolean(pulled.manifest)
  };
}
