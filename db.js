/**
 * db.js - IndexedDB storage layer for multi-project long-form writing studio
 * Supports massive manuscripts with arbitrary navigator nesting and deterministic ordering.
 */

const DB_NAME = 'manuscript-studio-db';
const DB_VERSION = 1;

let dbInstance = null;

export async function openDB() {
  if (dbInstance) return dbInstance;

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      // Store 1: Projects
      if (!db.objectStoreNames.contains('projects')) {
        const projectStore = db.createObjectStore('projects', { keyPath: 'id' });
        projectStore.createIndex('updated_at', 'updated_at', { unique: false });
      }

      // Store 2: Navigator Items (Manuscript, Reference, and Rubbish items)
      if (!db.objectStoreNames.contains('items')) {
        const itemStore = db.createObjectStore('items', { keyPath: 'id' });
        itemStore.createIndex('project_id', 'project_id', { unique: false });
        itemStore.createIndex('parent_id', 'parent_id', { unique: false });
        itemStore.createIndex('project_parent', ['project_id', 'parent_id'], { unique: false });
        itemStore.createIndex('project_root', ['project_id', 'root_type'], { unique: false });
      }

      // Store 3: File System Directory Handles for local folder sync
      if (!db.objectStoreNames.contains('file_handles')) {
        db.createObjectStore('file_handles', { keyPath: 'project_id' });
      }
    };

    request.onsuccess = (event) => {
      dbInstance = event.target.result;
      resolve(dbInstance);
    };

    request.onerror = (event) => {
      console.error('IndexedDB error:', event.target.error);
      reject(event.target.error);
    };
  });
}

// -------------------------------------------------------------
// Projects API
// -------------------------------------------------------------

export async function getAllProjects() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', 'readonly');
    const store = tx.objectStore('projects');
    const request = store.getAll();
    request.onsuccess = () => {
      const list = request.result || [];
      list.sort((a, b) => b.updated_at - a.updated_at);
      resolve(list);
    };
    request.onerror = () => reject(tx.error);
  });
}

export async function getProject(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', 'readonly');
    const store = tx.objectStore('projects');
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(tx.error);
  });
}

export async function createProject(project) {
  const db = await openDB();
  const now = Date.now();
  const newProj = {
    id: project.id || `proj_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    title: project.title || 'Untitled Project',
    author: project.author || 'Author',
    created_at: project.created_at || now,
    updated_at: project.updated_at || now,
    settings: project.settings || { target_words: 50000, theme: 'light' }
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', 'readwrite');
    const store = tx.objectStore('projects');
    const request = store.put(newProj);
    request.onsuccess = () => resolve(newProj);
    request.onerror = () => reject(tx.error);
  });
}

export async function updateProject(project) {
  const db = await openDB();
  project.updated_at = Date.now();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', 'readwrite');
    const store = tx.objectStore('projects');
    const request = store.put(project);
    request.onsuccess = () => resolve(project);
    request.onerror = () => reject(tx.error);
  });
}

export async function deleteProject(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['projects', 'items', 'file_handles'], 'readwrite');
    tx.objectStore('projects').delete(id);
    tx.objectStore('file_handles').delete(id);

    // Delete all items belonging to this project
    const itemStore = tx.objectStore('items');
    const index = itemStore.index('project_id');
    const req = index.getAllKeys(id);
    req.onsuccess = () => {
      for (const key of req.result) {
        itemStore.delete(key);
      }
    };
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

// -------------------------------------------------------------
// Navigator Items API
// -------------------------------------------------------------

export async function getItemsByProject(projectId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readonly');
    const store = tx.objectStore('items');
    const index = store.index('project_id');
    const request = index.getAll(projectId);
    request.onsuccess = () => {
      const items = request.result || [];
      // Sort in ascending sort_order
      items.sort((a, b) => a.sort_order - b.sort_order);
      resolve(items);
    };
    request.onerror = () => reject(tx.error);
  });
}

export async function getItem(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readonly');
    const store = tx.objectStore('items');
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(tx.error);
  });
}

export async function saveItem(item) {
  const db = await openDB();
  item.updated_at = Date.now();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['items', 'projects'], 'readwrite');
    const store = tx.objectStore('items');
    store.put(item);

    // Update project touch time
    const projStore = tx.objectStore('projects');
    const projReq = projStore.get(item.project_id);
    projReq.onsuccess = () => {
      if (projReq.result) {
        projReq.result.updated_at = Date.now();
        projStore.put(projReq.result);
      }
    };

    tx.oncomplete = () => resolve(item);
    tx.onerror = () => reject(tx.error);
  });
}

export async function createItem({
  projectId,
  parentId = null,
  rootType = 'manuscript', // 'manuscript' | 'reference' | 'rubbish'
  type = 'document', // 'folder' | 'document'
  title = 'Untitled',
  content = '',
  synopsis = '',
  sortOrder = null
}) {
  const db = await openDB();
  const items = await getItemsByProject(projectId);
  const siblings = items.filter(i => i.parent_id === parentId && i.root_type === rootType);

  const finalSortOrder = (sortOrder !== null && sortOrder !== undefined) 
    ? sortOrder 
    : siblings.length;

  const newItem = {
    id: `item_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    project_id: projectId,
    parent_id: parentId,
    root_type: rootType,
    type,
    title,
    content,
    synopsis,
    status: 'Draft',
    sort_order: finalSortOrder,
    created_at: Date.now(),
    updated_at: Date.now()
  };

  return saveItem(newItem);
}

/**
 * Reorder or move item across parents, roots, or positions
 */
export async function moveItem({
  itemId,
  newParentId,
  newRootType,
  newSortOrder
}) {
  const db = await openDB();
  return new Promise(async (resolve, reject) => {
    const tx = db.transaction(['items', 'projects'], 'readwrite');
    const store = tx.objectStore('items');

    const getReq = store.get(itemId);
    getReq.onsuccess = () => {
      const targetItem = getReq.result;
      if (!targetItem) {
        return reject(new Error('Item not found'));
      }

      const projectId = targetItem.project_id;
      const index = store.index('project_id');
      const allReq = index.getAll(projectId);

      allReq.onsuccess = () => {
        const allItems = allReq.result;

        // Old siblings (excluding target)
        const oldSiblings = allItems
          .filter(i => i.id !== itemId && i.parent_id === targetItem.parent_id && i.root_type === targetItem.root_type)
          .sort((a, b) => a.sort_order - b.sort_order);

        // Normalize old siblings sort order
        oldSiblings.forEach((sibling, idx) => {
          sibling.sort_order = idx;
          store.put(sibling);
        });

        // Update target item
        targetItem.parent_id = newParentId;
        targetItem.root_type = newRootType;
        targetItem.updated_at = Date.now();

        // New siblings
        const newSiblings = allItems
          .filter(i => i.id !== itemId && i.parent_id === newParentId && i.root_type === newRootType)
          .sort((a, b) => a.sort_order - b.sort_order);

        // Insert at target index
        const safeIndex = Math.max(0, Math.min(newSortOrder, newSiblings.length));
        newSiblings.splice(safeIndex, 0, targetItem);

        // Reassign clean contiguous sort orders
        newSiblings.forEach((sibling, idx) => {
          sibling.sort_order = idx;
          store.put(sibling);
        });

        // Touch project
        const projStore = tx.objectStore('projects');
        const projReq = projStore.get(projectId);
        projReq.onsuccess = () => {
          if (projReq.result) {
            projReq.result.updated_at = Date.now();
            projStore.put(projReq.result);
          }
        };
      };
    };

    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Move item and its descendants to Rubbish
 */
export async function moveToRubbish(itemId) {
  const item = await getItem(itemId);
  if (!item) return;

  const allItems = await getItemsByProject(item.project_id);
  const idsToMove = collectSubtreeIds(allItems, itemId);

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    const store = tx.objectStore('items');

    for (const id of idsToMove) {
      const it = allItems.find(x => x.id === id);
      if (it) {
        it.previous_root = it.root_type;
        it.previous_parent = it.parent_id;
        it.root_type = 'rubbish';
        it.parent_id = (id === itemId) ? null : it.parent_id;
        it.updated_at = Date.now();
        store.put(it);
      }
    }

    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Restore an item from Rubbish back to its original or default root
 */
export async function restoreFromRubbish(itemId) {
  const item = await getItem(itemId);
  if (!item) return;

  const allItems = await getItemsByProject(item.project_id);
  const idsToRestore = collectSubtreeIds(allItems, itemId);

  const targetRoot = item.previous_root || 'manuscript';

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    const store = tx.objectStore('items');

    for (const id of idsToRestore) {
      const it = allItems.find(x => x.id === id);
      if (it) {
        it.root_type = targetRoot;
        if (id === itemId) {
          it.parent_id = null; // restore to root level
        }
        it.updated_at = Date.now();
        store.put(it);
      }
    }

    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Permanently delete item or empty Rubbish
 */
export async function emptyRubbish(projectId) {
  const db = await openDB();
  const allItems = await getItemsByProject(projectId);
  const rubbishItems = allItems.filter(i => i.root_type === 'rubbish');

  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    const store = tx.objectStore('items');
    for (const item of rubbishItems) {
      store.delete(item.id);
    }
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteItemPermanently(itemId) {
  const db = await openDB();
  const item = await getItem(itemId);
  if (!item) return;

  const allItems = await getItemsByProject(item.project_id);
  const idsToDelete = collectSubtreeIds(allItems, itemId);

  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    const store = tx.objectStore('items');
    for (const id of idsToDelete) {
      store.delete(id);
    }
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Duplicate an item and its children
 */
export async function duplicateItem(itemId) {
  const source = await getItem(itemId);
  if (!source) return null;

  const allItems = await getItemsByProject(source.project_id);
  const siblings = allItems.filter(i => i.parent_id === source.parent_id && i.root_type === source.root_type);

  const cloneMap = new Map();
  const newRootId = `item_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  cloneMap.set(source.id, newRootId);

  const clonedRoot = {
    ...source,
    id: newRootId,
    title: `${source.title} (Copy)`,
    sort_order: siblings.length,
    created_at: Date.now(),
    updated_at: Date.now()
  };

  const toCreate = [clonedRoot];

  // Helper to deep copy descendants
  function copyChildren(parentId, newParentId) {
    const children = allItems.filter(i => i.parent_id === parentId);
    for (const child of children) {
      const newChildId = `item_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      cloneMap.set(child.id, newChildId);
      toCreate.push({
        ...child,
        id: newChildId,
        parent_id: newParentId,
        created_at: Date.now(),
        updated_at: Date.now()
      });
      if (child.type === 'folder') {
        copyChildren(child.id, newChildId);
      }
    }
  }

  if (source.type === 'folder') {
    copyChildren(source.id, newRootId);
  }

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    const store = tx.objectStore('items');
    for (const item of toCreate) {
      store.put(item);
    }
    tx.oncomplete = () => resolve(clonedRoot);
    tx.onerror = () => reject(tx.error);
  });
}

function collectSubtreeIds(allItems, rootId) {
  const ids = [rootId];
  function recurse(parent) {
    const children = allItems.filter(i => i.parent_id === parent);
    for (const c of children) {
      ids.push(c.id);
      if (c.type === 'folder') recurse(c.id);
    }
  }
  recurse(rootId);
  return ids;
}

// -------------------------------------------------------------
// Directory Handle Storage (File System Access API)
// -------------------------------------------------------------

export async function saveDirectoryHandle(projectId, handle) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('file_handles', 'readwrite');
    const store = tx.objectStore('file_handles');
    store.put({ project_id: projectId, handle });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getDirectoryHandle(projectId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('file_handles', 'readonly');
    const store = tx.objectStore('file_handles');
    const req = store.get(projectId);
    req.onsuccess = () => resolve(req.result ? req.result.handle : null);
    req.onerror = () => reject(tx.error);
  });
}

export async function removeDirectoryHandle(projectId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('file_handles', 'readwrite');
    const store = tx.objectStore('file_handles');
    store.delete(projectId);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

// -------------------------------------------------------------
// Initial Project Seed Generator
// -------------------------------------------------------------

export async function seedInitialProjectIfEmpty() {
  const projects = await getAllProjects();
  if (projects.length === 0) {
    return createExampleProject('proj_default_seed');
  }
  return projects[0];
}

export async function createExampleProject(customId = null) {
  const demoProject = await createProject({
    id: customId || undefined,
    title: 'Example Manuscript',
    author: 'Your Name',
    settings: {
      target_words: 50000,
      theme: 'light'
    }
  });

  const pid = demoProject.id;

  // Manuscript Hierarchy (Example Outline):
  // Part One: Getting Started (Folder)
  //   Chapter 1: Welcome & Editor Basics (Folder)
  //     Page 1: How This Studio Works (Doc)
  //     Page 2: Continuous View & Split Screen (Doc)
  //   Chapter 2: Organising Chapters & Pages (Folder)
  //     Page 1: Structuring Your Navigator (Doc)
  //     Page 2: Formatting & Scene Breaks (Doc)
  // Part Two: Syncing & Publishing (Folder)
  //   Chapter 3: Sync, Import & Export (Folder)
  //     Page 1: Local Folder Sync & Backups (Doc)
  //     Page 2: Exporting & Typography (Doc)
  //
  // Reference Hierarchy:
  // Outline (Folder)
  //   Book Outline Example (Doc)
  //   Chapter Beat Sheet (Doc)
  // Reference Notes (Folder)
  //   Character & Subject Template (Doc)
  //   Setting & Background Template (Doc)

  const partOne = await createItem({
    projectId: pid,
    rootType: 'manuscript',
    type: 'folder',
    title: 'Part One: Getting Started',
    sortOrder: 0
  });

  const chapOne = await createItem({
    projectId: pid,
    parentId: partOne.id,
    rootType: 'manuscript',
    type: 'folder',
    title: 'Chapter 1: Welcome & Editor Basics',
    sortOrder: 0
  });

  await createItem({
    projectId: pid,
    parentId: chapOne.id,
    rootType: 'manuscript',
    type: 'document',
    title: 'Page 1: How This Studio Works',
    sortOrder: 0,
    synopsis: 'Introduces the Navigator hierarchy, distraction-free Markdown editor, local auto-save, and live word counts.',
    content: `# Page 1: How This Studio Works

Welcome to **Manuscript Studio**. This example project demonstrates how a book is organised into **Parts**, **Chapters**, and **Pages** in the **Navigator** on the left, alongside an example **Outline** and **Reference Notes** in the **Reference** section.

Everything placed inside the **Manuscript** root is included when you export your finished book. Anything kept under **Reference** stays out of the final export, making it the ideal place for your outline, beat sheets, and background notes. Every keystroke is automatically saved locally in your browser's IndexedDB database as clean Markdown, and live word counts update in the status bar below.

***

## Placeholder Body Copy

Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.

Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. Curabitur pretium tincidunt lacus, nulla gravida orci a odio. Nullam varius, turpis et commodo pharetra, est eros bibendum elit, nec luctus magna felis sollicitudin mauris. Integer in mauris eu nibh euismod gravida.

Duis ac tellus et risus vulputate vehicula. Donec lobortis risus a elit. Etiam tempor. Ut ullamcorper, ligula eu tempor congue, eros est euismod turpis, id tincidunt sapien risus a quam. Maecenas fermentum consequat mi. Donec fermentum. Pellentesque malesuada nulla a mi.`
  });

  await createItem({
    projectId: pid,
    parentId: chapOne.id,
    rootType: 'manuscript',
    type: 'document',
    title: 'Page 2: Continuous View & Split Screen',
    sortOrder: 1,
    synopsis: 'Explains Continuous View for folders and side-by-side Split Screen drafting.',
    content: `# Page 2: Continuous View & Split Screen

Click any **Chapter** or **Part** folder in the Navigator—or double-click the **Manuscript** heading—to open **Continuous View**. All pages inside that folder stack vertically in a single continuous scroll so you can read and edit seamlessly across page boundaries.

To consult your outline while drafting, click **Split Screen** in the top bar (or press \`Ctrl+\\\`). Click the right pane to focus it, then select **Book Outline Example** or **Chapter Beat Sheet** under **Reference → Outline** to view your plan side-by-side with your manuscript.

***

## Placeholder Body Copy

Pellentesque habitant morbi tristique senectus et netus et malesuada fames ac turpis egestas. Vestibulum tortor quam, feugiat vitae, ultricies eget, tempor sit amet, ante. Donec eu libero sit amet quam egestas semper. Aenean ultricies mi vitae est. Mauris placerat eleifend leo.

Quisque sit amet est et sapien ullamcorper pharetra. Vestibulum erat wisi, condimentum sed, commodo vitae, ornare sit amet, wisi. Aenean fermentum, elit eget tincidunt condimentum, eros ipsum rutrum orci, sagittis tempus lacus enim ac dui. Donec non enim in turpis pulvinar facilisis.

Ut felis. Praesent dapibus, neque id cursus faucibus, tortor neque egestas augue, eu vulputate magna eros eu erat. Aliquam erat volutpat. Nam dui mi, tincidunt quis, accumsan porttitor, facilisis luctus, metus.`
  });

  const chapTwo = await createItem({
    projectId: pid,
    parentId: partOne.id,
    rootType: 'manuscript',
    type: 'folder',
    title: 'Chapter 2: Organising Chapters & Pages',
    sortOrder: 1
  });

  await createItem({
    projectId: pid,
    parentId: chapTwo.id,
    rootType: 'manuscript',
    type: 'document',
    title: 'Page 1: Structuring Your Navigator',
    sortOrder: 0,
    synopsis: 'Explains adding pages and folders, drag-and-drop reordering, inline renaming, duplicating, and Rubbish recovery.',
    content: `# Page 1: Structuring Your Navigator

Your Navigator acts as a live structural outline for your entire project. Use **+ Page** (\`Ctrl+N\`) and **+ Folder** at the top of the sidebar to expand your manuscript, or hover over any folder to add a page directly inside it.

- **Reorder & Nest:** Drag any chapter or page up or down to change its position, or drop it onto the centre of a folder to nest it inside.
- **Rename Inline:** Double-click any item in the Navigator (or click its pencil icon) to rename it immediately.
- **Duplicate & Rubbish:** Clone whole chapters with one click, or move unwanted drafts to **Rubbish**, where they can be restored at any time.

***

## Placeholder Body Copy

Phasellus ultrices nulla quis nibh. Quisque a lectus. Donec consectetuer ligula vulputate sem tristique cursus. Nam nulla quam, gravida non, commodo a, sodales sit amet, nisi. Pellentesque fermentum dolor. Aliquam quam lectus, facilisis auctor, ultrices ut, elementum vulputate, nunc.

Sed adipiscing ornare risus. Morbi est est, blandit sit amet, sagittis vel, euismod vel, velit. Pellentesque egestas sem. Suspendisse commodo ullamcorper magna. Nulla sed leo. Class aptent taciti sociosqu ad litora torquent per conubia nostra, per inceptos himenaeos.

Vestibulum ante ipsum primis in faucibus orci luctus et ultrices posuere cubilia curae; Fusce id purus. Ut varius tincidunt libero. Phasellus dolor. Maecenas vestibulum mollis diam. Pellentesque ut neque.`
  });

  await createItem({
    projectId: pid,
    parentId: chapTwo.id,
    rootType: 'manuscript',
    type: 'document',
    title: 'Page 2: Formatting & Scene Breaks',
    sortOrder: 1,
    synopsis: 'Demonstrates headings, bold, italic, lists, blockquotes, and scene dividers in the WYSIWYG Markdown editor.',
    content: `# Page 2: Formatting & Scene Breaks

The editor toolbar gives you rich-text formatting whilst storing standard, portable Markdown underneath. Use keyboard shortcuts for **bold** (\`Ctrl+B\`), *italic* (\`Ctrl+I\`), links (\`Ctrl+K\`), headings (\`Ctrl+1\`, \`Ctrl+2\`, \`Ctrl+3\`), normal paragraphs (\`Ctrl+0\`), and the \`*** Divider\` button for classic scene breaks. You can also type bare URLs like https://example.com or standard Markdown links such as [Example Reference](https://example.com) directly in your prose.

> Tip: Keep chapter and page headings consistent so that Continuous View and exported drafts always stay clean and well-structured.

***

## Placeholder Body Copy

Fusce vulputate eleifend sapien. Vestibulum purus quam, scelerisque ut, mollis sed, nonummy id, metus. Nullam accumsan lorem in dui. Cras ultricies mi eu turpis hendrerit fringilla. Vestibulum ante ipsum primis in faucibus orci luctus et ultrices posuere cubilia curae; In ac dui quis mi consectetuer lacinia.

Nam pretium turpis et arcu. Duis arcu tortor, suscipit eget, imperdiet nec, imperdiet iaculis, ipsum. Sed aliquam ultrices mauris. Integer ante arcu, accumsan a, consectetuer eget, posuere ut, mauris. Praesent adipiscing. Phasellus ullamcorper ipsum rutrum nunc.

Nunc nonummy metus. Vestibulum volutpat pretium libero. Cras id dui. Aenean ut eros et nisl sagittis vestibulum. Nullam nulla eros, ultricies sit amet, nonummy id, imperdiet feugiat, pede.`
  });

  const partTwo = await createItem({
    projectId: pid,
    rootType: 'manuscript',
    type: 'folder',
    title: 'Part Two: Syncing & Publishing',
    sortOrder: 1
  });

  const chapThree = await createItem({
    projectId: pid,
    parentId: partTwo.id,
    rootType: 'manuscript',
    type: 'folder',
    title: 'Chapter 3: Sync, Import & Export',
    sortOrder: 0
  });

  await createItem({
    projectId: pid,
    parentId: chapThree.id,
    rootType: 'manuscript',
    type: 'document',
    title: 'Page 1: Local Folder Sync & Backups',
    sortOrder: 0,
    synopsis: 'Explains Git-friendly local folder synchronisation, pulling external changes, importing manuscripts, and JSON backups.',
    content: `# Page 1: Local Folder Sync & Backups

Click **Link Local Folder** in the top bar (supported in Chromium-based browsers) to mirror your project into numbered Markdown subdirectories on disk—ideal for clean Git diffs and external backups. If you edit files outside the studio or run \`git pull\`, use **Pull from Disk** to bring those changes straight back into your Navigator.

You can also click **Import** to bring in existing Markdown (\`.md\`), Plain Text (\`.txt\`), Scrivener (\`.scriv\`), or JSON backup archives, and manage multiple books from the project switcher in the top-left corner.

***

## Placeholder Body Copy

Praesent congue erat at massa. Sed cursus turpis vitae tortor. Donec posuere vulputate arcu. Phasellus accumsan cursus velit. Vestibulum ante ipsum primis in faucibus orci luctus et ultrices posuere cubilia curae; Sed aliquam, nisi quis porttitor congue, elit erat euismod orci, ac placerat dolor lectus quis orci.

Phasellus consectetuer vestibulum elit. Aenean tellus metus, bibendum sed, posuere ac, mattis non, nunc. Vestibulum fringilla pede sit amet augue. In turpis. Pellentesque posuere. Praesent turpis. Aenean posuere, tortor sed cursus feugiat, nunc augue blandit nunc, eu sollicitudin urna dolor sagittis lacus.

Donec elit libero, sodales nec, volutpat a, suscipit non, turpis. Nullam sagittis. Suspendisse pulvinar, augue ac venenatis condimentum, sem libero volutpat nibh, nec pellentesque velit pede quis nunc.`
  });

  await createItem({
    projectId: pid,
    parentId: chapThree.id,
    rootType: 'manuscript',
    type: 'document',
    title: 'Page 2: Exporting & Typography',
    sortOrder: 1,
    synopsis: 'Explains exporting selected chapters to PDF, Markdown, HTML, or Plain Text, and customising studio typography.',
    content: `# Page 2: Exporting & Typography

When you are ready to share or print a draft, click **Export** in the top bar. Select the exact chapters and pages you wish to include, choose a title page and scene separator, and export to **Print / PDF**, **Markdown**, **Self-Contained HTML**, or **Plain Text**.

To tailor the reading and writing experience, click **Aa Fonts & Appearance** to adjust interface and manuscript fonts, text size (\`Ctrl+=\` / \`Ctrl+-\`), and line spacing, or click the moon/sun button to toggle between Light and Dark themes.

***

## Placeholder Body Copy

Etiam sit amet orci eget eros faucibus tincidunt. Duis leo. Sed fringilla mauris sit amet nibh. Donec sodales sagittis magna. Sed consequat, leo eget bibendum sodales, augue velit cursus nunc, quis gravida magna mi a libero. Fusce vulputate eleifend sapien.

Curabitur ullamcorper ultricies nisi. Nam eget dui. Etiam rhoncus. Maecenas tempus, tellus eget condimentum rhoncus, sem quam semper libero, sit amet adipiscing sem neque sed ipsum. Nam quam nunc, blandit vel, luctus pulvinar, hendrerit id, lorem.

Maecenas nec odio et ante tincidunt tempus. Donec vitae sapien ut libero venenatis faucibus. Nullam quis ante. Etiam sit amet orci eget eros faucibus tincidunt.`
  });

  // Reference Root: Example Outline & Reference Notes
  const outlineFolder = await createItem({
    projectId: pid,
    rootType: 'reference',
    type: 'folder',
    title: 'Outline',
    sortOrder: 0
  });

  await createItem({
    projectId: pid,
    parentId: outlineFolder.id,
    rootType: 'reference',
    type: 'document',
    title: 'Book Outline Example',
    sortOrder: 0,
    synopsis: 'Master structural outline demonstrating how to map Parts, Chapters, Pages, and targets in Reference.',
    content: `# Book Outline Example

Use this document to plan the high-level architecture of your book before or during drafting. Because it lives inside **Reference**, it will never appear in your exported manuscript—and you can open it in **Split Screen** (\`Ctrl+\\\`) alongside any chapter you are writing.

## Project Overview

- **Working Title:** Example Manuscript
- **Target Word Count:** 50,000 words
- **Core Premise:** Demonstrate a clean multi-part book structure with explanatory notes and Lorem ipsum placeholder bulk.
- **Audience & Tone:** Clear, structured, and easy to adapt to fiction or non-fiction projects.

## Part One: Getting Started (Act I — Setup)

### Chapter 1: Welcome & Editor Basics

1. **Page 1: How This Studio Works** — Introduce the Navigator, auto-save, Markdown storage, and word count tracking. *Lorem ipsum dolor sit amet, consectetur adipiscing elit.*
2. **Page 2: Continuous View & Split Screen** — Show continuous folder scrolling and side-by-side outline reference. *Pellentesque habitant morbi tristique senectus et netus.*

### Chapter 2: Organising Chapters & Pages

1. **Page 1: Structuring Your Navigator** — Cover adding folders/pages, drag-and-drop reordering, renaming, and Rubbish recovery. *Phasellus ultrices nulla quis nibh, quisque a lectus.*
2. **Page 2: Formatting & Scene Breaks** — Showcase toolbar controls, shortcuts, quotes, lists, and \`***\` dividers. *Fusce vulputate eleifend sapien, vestibulum purus quam.*

## Part Two: Syncing & Publishing (Act II & III — Delivery)

### Chapter 3: Sync, Import & Export

1. **Page 1: Local Folder Sync & Backups** — Explain Git-friendly folder mirroring, external edits, importing, and JSON backups. *Praesent congue erat at massa, sed cursus turpis vitae tortor.*
2. **Page 2: Exporting & Typography** — Cover exporting to PDF/Markdown/HTML/Text and personalising fonts and themes. *Etiam sit amet orci eget eros faucibus tincidunt.*

***

## Extended Synopsis Notes (Lorem Ipsum)

Lorem ipsum dolor sit amet, consectetur adipiscing elit. Integer nec odio. Praesent libero. Sed cursus ante dapibus diam. Sed nisi. Nulla quis sem at nibh elementum imperdiet. Duis sagittis ipsum. Praesent mauris. Fusce nec tellus sed augue semper porta.

Mauris massa. Vestibulum lacinia arcu eget nulla. Class aptent taciti sociosqu ad litora torquent per conubia nostra, per inceptos himenaeos. Curabitur sodales ligula in libero. Sed dignissim lacinia nunc.`
  });

  await createItem({
    projectId: pid,
    parentId: outlineFolder.id,
    rootType: 'reference',
    type: 'document',
    title: 'Chapter Beat Sheet',
    sortOrder: 1,
    synopsis: 'Scene-by-scene beat sheet template tracking goals, key turning points, and drafting status.',
    content: `# Chapter Beat Sheet

A beat sheet breaks each chapter down into concrete writing goals so you always know what a page needs to accomplish before you start drafting.

## Chapter 1: Welcome & Editor Basics

- **Page 1 — Goal:** Orient the writer in the workspace. **Status:** Drafted. **Beat:** Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt.
- **Page 2 — Goal:** Demonstrate Continuous View and Split Screen. **Status:** Drafted. **Beat:** Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip.

## Chapter 2: Organising Chapters & Pages

- **Page 1 — Goal:** Show Navigator drag-and-drop and item management. **Status:** Drafted. **Beat:** Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore.
- **Page 2 — Goal:** Demonstrate rich Markdown formatting and scene dividers. **Status:** Drafted. **Beat:** Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt.

## Chapter 3: Sync, Import & Export

- **Page 1 — Goal:** Explain local Git folder sync and project backups. **Status:** Drafted. **Beat:** Curabitur pretium tincidunt lacus, nulla gravida orci a odio nullam varius.
- **Page 2 — Goal:** Walk through export formats and typography controls. **Status:** Drafted. **Beat:** Maecenas fermentum consequat mi, pellentesque malesuada nulla a mi.`
  });

  const notesFolder = await createItem({
    projectId: pid,
    rootType: 'reference',
    type: 'folder',
    title: 'Reference Notes',
    sortOrder: 1
  });

  await createItem({
    projectId: pid,
    parentId: notesFolder.id,
    rootType: 'reference',
    type: 'document',
    title: 'Character & Subject Template',
    sortOrder: 0,
    synopsis: 'Reusable template for character sheets or non-fiction subject profiles.',
    content: `# Character & Subject Template

Store character sheets, interview subjects, or recurring themes here so you can check details quickly in Split Screen without losing your place in the manuscript.

- **Name / Subject:** Example Protagonist (or Topic)
- **Role:** Primary viewpoint or core case study
- **Motivation / Objective:** Lorem ipsum dolor sit amet, consectetur adipiscing elit.
- **Key Conflict / Challenge:** Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.
- **Arc / Resolution Notes:** Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris.

***

## Background Notes (Lorem Ipsum)

Lorem ipsum dolor sit amet, consectetur adipiscing elit. Vivamus lacinia odio vitae vestibulum vestibulum. Cras venenatis euismod malesuada. Nullam ac erat ante. Phasellus sit amet libero nec nunc malesuada fermentum.`
  });

  await createItem({
    projectId: pid,
    parentId: notesFolder.id,
    rootType: 'reference',
    type: 'document',
    title: 'Setting & Background Template',
    sortOrder: 1,
    synopsis: 'Reusable template for locations, timelines, citations, and background material.',
    content: `# Setting & Background Template

Use Reference documents like this one for locations, historical timelines, source citations, or technical background material linked to your chapters.

- **Location / Topic:** Primary Setting or Reference Area
- **Time Period / Context:** Lorem ipsum dolor sit amet
- **Key Details:** Consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore.
- **Sources & Links:** [Example Source](https://example.com) or paste a direct URL such as https://example.org/reference to create an automatic link.

***

## Detailed Reference Notes (Lorem Ipsum)

Curabitur non nulla sit amet nisl tempus convallis quis ac lectus. Proin eget tortor risus. Pellentesque in ipsum id orci porta dapibus. Vivamus magna justo, lacinia eget consectetur sed, convallis at tellus. Nulla quis lorem ut libero malesuada feugiat.`
  });

  return demoProject;
}
