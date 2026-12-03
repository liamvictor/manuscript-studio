/**
 * fs-sync.js - Local Folder Synchronisation via File System Access API
 * Mirrors the active project into clean, numbered Markdown files ideal for Git.
 */

import { getItemsByProject, saveDirectoryHandle, getDirectoryHandle, removeDirectoryHandle, saveItem, createItem } from './db.js';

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

  // Separate Manuscript and Reference items (exclude Rubbish from disk)
  const manuscriptItems = items.filter(i => i.root_type === 'manuscript');
  const referenceItems = items.filter(i => i.root_type === 'reference');

  if (onProgress) onProgress('Synchronising Manuscript…');
  const manuscriptDir = await dirHandle.getDirectoryHandle('Manuscript', { create: true });
  await syncDirectoryBranch(manuscriptDir, manuscriptItems, null);

  if (onProgress) onProgress('Synchronising Reference…');
  const referenceDir = await dirHandle.getDirectoryHandle('Reference', { create: true });
  await syncDirectoryBranch(referenceDir, referenceItems, null);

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

      // Write content with clean YAML-style front matter
      let fileBody = '';
      if (item.synopsis || item.status) {
        fileBody += `---\ntitle: "${item.title.replace(/"/g, '\\"')}"\n`;
        if (item.status) fileBody += `status: "${item.status}"\n`;
        if (item.synopsis) fileBody += `synopsis: "${item.synopsis.replace(/"/g, '\\"')}"\n`;
        fileBody += `---\n\n`;
      }
      fileBody += (item.content || '');

      await writable.write(fileBody);
      await writable.close();
    }
  }

  // Remove obsolete files / folders that no longer exist in this branch
  try {
    for await (const [name, handle] of parentDirHandle.entries()) {
      if (!expectedNames.has(name) && name !== 'README.md') {
        await parentDirHandle.removeEntry(name, { recursive: handle.kind === 'directory' });
      }
    }
  } catch (e) {
    // Some browsers or FS types may restrict directory listing/removal; fail gracefully
    console.warn('Clean-up scan warning:', e);
  }
}

/**
 * Pull / Reload changes from disk into IndexedDB
 * Reads files recursively, updating existing items or creating missing items
 */
export async function pullProjectFromDisk(project, onProgress = null) {
  const dirHandle = await getDirectoryHandle(project.id);
  if (!dirHandle) return { success: false, reason: 'No directory linked' };

  const hasPerm = await verifyPermission(dirHandle, false);
  if (!hasPerm) {
    return { success: false, reason: 'Directory read permission not granted' };
  }

  if (onProgress) onProgress('Reading files from disk…');

  const existingItems = await getItemsByProject(project.id);
  const existingMap = new Map();
  existingItems.forEach(it => {
    existingMap.set(`${it.root_type}:${it.parent_id || 'root'}:${slugify(it.title)}`, it);
  });

  // Pull Manuscript
  try {
    const manuscriptDir = await dirHandle.getDirectoryHandle('Manuscript');
    await pullBranch(project.id, manuscriptDir, 'manuscript', null, existingMap);
  } catch (e) {
    console.warn('Manuscript directory not found or unreadable on disk', e);
  }

  // Pull Reference (with fallback to legacy Research directory if present)
  try {
    const referenceDir = await dirHandle.getDirectoryHandle('Reference');
    await pullBranch(project.id, referenceDir, 'reference', null, existingMap);
  } catch (e) {
    try {
      const legacyDir = await dirHandle.getDirectoryHandle('Research');
      await pullBranch(project.id, legacyDir, 'reference', null, existingMap);
    } catch (legacyErr) {
      console.warn('Reference directory not found or unreadable on disk', legacyErr);
    }
  }

  if (onProgress) onProgress('Disk pull complete');
  return { success: true };
}

async function pullBranch(projectId, dirHandle, rootType, parentId, existingMap) {
  const entries = [];
  for await (const [name, handle] of dirHandle.entries()) {
    entries.push({ name, handle });
  }

  // Sort entries naturally (e.g. 01-..., 02-...)
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  for (let idx = 0; idx < entries.length; idx++) {
    const { name, handle } = entries[idx];
    if (name.startsWith('.')) continue; // skip hidden

    // Strip prefix digits like "01-"
    const cleanTitle = name
      .replace(/^\d+-/, '')
      .replace(/\.md$/i, '')
      .replace(/[-_]/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase());

    const slug = slugify(cleanTitle);
    const key = `${rootType}:${parentId || 'root'}:${slug}`;
    const existing = existingMap.get(key);

    if (handle.kind === 'directory') {
      let folderItem = existing;
      if (!folderItem) {
        folderItem = await createItem({
          projectId,
          parentId,
          rootType,
          type: 'folder',
          title: cleanTitle,
          sortOrder: idx
        });
      } else {
        folderItem.sort_order = idx;
        await saveItem(folderItem);
      }

      await pullBranch(projectId, handle, rootType, folderItem.id, existingMap);
    } else if (handle.kind === 'file' && name.endsWith('.md')) {
      const file = await handle.getFile();
      const text = await file.text();

      // Parse optional YAML front matter
      let content = text;
      let title = cleanTitle;
      let synopsis = '';
      let status = 'Draft';

      const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
      if (fmMatch) {
        content = fmMatch[2].trim();
        const fmLines = fmMatch[1].split(/\r?\n/);
        for (const line of fmLines) {
          const tMatch = line.match(/^title:\s*"(.*)"/);
          if (tMatch) title = tMatch[1];
          const sMatch = line.match(/^status:\s*"(.*)"/);
          if (sMatch) status = sMatch[1];
          const synMatch = line.match(/^synopsis:\s*"(.*)"/);
          if (synMatch) synopsis = synMatch[1];
        }
      }

      if (existing) {
        existing.content = content;
        existing.title = title;
        existing.synopsis = synopsis || existing.synopsis;
        existing.status = status || existing.status;
        existing.sort_order = idx;
        await saveItem(existing);
      } else {
        await createItem({
          projectId,
          parentId,
          rootType,
          type: 'document',
          title,
          content,
          synopsis,
          sortOrder: idx
        });
      }
    }
  }
}
