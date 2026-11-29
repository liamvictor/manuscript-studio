/**
 * db.js - IndexedDB storage layer for multi-project Scrivener-style writing app
 * Supports massive manuscripts with arbitrary binder nesting and deterministic ordering.
 */

const DB_NAME = 'scrivener-writer-db';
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

      // Store 2: Binder Items (Manuscript, Research, and Trash items)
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
// Binder Items API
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
  rootType = 'manuscript', // 'manuscript' | 'research' | 'trash'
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
 * Move item and its descendants to Trash
 */
export async function moveToTrash(itemId) {
  const item = await getItem(itemId);
  if (!item) return;

  const allItems = await getItemsByProject(item.project_id);
  const idsToTrash = collectSubtreeIds(allItems, itemId);

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    const store = tx.objectStore('items');

    for (const id of idsToTrash) {
      const it = allItems.find(x => x.id === id);
      if (it) {
        it.previous_root = it.root_type;
        it.previous_parent = it.parent_id;
        it.root_type = 'trash';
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
 * Restore an item from Trash back to its original or default root
 */
export async function restoreFromTrash(itemId) {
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
 * Permanently delete item or empty trash
 */
export async function emptyTrash(projectId) {
  const db = await openDB();
  const allItems = await getItemsByProject(projectId);
  const trashItems = allItems.filter(i => i.root_type === 'trash');

  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    const store = tx.objectStore('items');
    for (const item of trashItems) {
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
  if (projects.length > 0) return projects[0];

  const now = Date.now();
  const demoProject = await createProject({
    id: 'proj_default_seed',
    title: 'The Shadow of St. Jude’s',
    author: 'A. C. Croft',
    settings: {
      target_words: 65000,
      theme: 'light'
    }
  });

  const pid = demoProject.id;

  // Manuscript Hierarchy:
  // Part One (Folder)
  //   Chapter One: The Fog at Midnight (Folder)
  //     Scene 1: St. Jude's Bell Tower (Doc)
  //     Scene 2: Footsteps in the Cloister (Doc)
  //   Chapter Two: Whispers in the Archives (Folder)
  //     Scene 1: The Dust of Ages (Doc)
  // Part Two (Folder)
  //   Chapter Three: The Alchemist's Seal (Folder)
  //     Scene 1: A Broken Key (Doc)

  const partOne = await createItem({
    projectId: pid,
    rootType: 'manuscript',
    type: 'folder',
    title: 'Part One: The Cloistered Veil',
    sortOrder: 0
  });

  const chapOne = await createItem({
    projectId: pid,
    parentId: partOne.id,
    rootType: 'manuscript',
    type: 'folder',
    title: 'Chapter One: The Fog at Midnight',
    sortOrder: 0
  });

  await createItem({
    projectId: pid,
    parentId: chapOne.id,
    rootType: 'manuscript',
    type: 'document',
    title: 'Scene 1: St. Jude’s Bell Tower',
    sortOrder: 0,
    synopsis: 'Julian inspects the ancient clock mechanism as midnight strikes across London.',
    content: `# Scene 1: St. Jude’s Bell Tower\n\nThe iron clapper struck the bell with a resonance that vibrated through Julian's chest. Below, the Thames was shrouded in an unyielding November mist, curling around the buttresses like pale smoke.\n\nHe checked his pocket watch. Twelve seconds past the hour. The courier was late.\n\n"You should not have climbed up here in this weather, Inspector," came a quiet voice from the archway behind him.\n\n***\n\nJulian turned slowly, his hand resting near his coat pocket. A figure stepped into the dim lantern light, wrapped in heavy wool and bearing an oilskin parcel.`
  });

  await createItem({
    projectId: pid,
    parentId: chapOne.id,
    rootType: 'manuscript',
    type: 'document',
    title: 'Scene 2: Footsteps in the Cloister',
    sortOrder: 1,
    synopsis: 'The stranger delivers a sealed wax cylinder before vanishing into the rain.',
    content: `# Scene 2: Footsteps in the Cloister\n\nThe wax cylinder was cold against Julian's palm. The seal bore the unmistakable crest of the St. Jude's Prior: two crossed keys beneath an open eye.\n\n"Who gave this to you?" Julian demanded.\n\n"A gentleman who paid in sovereign coin," the stranger replied, stepping backwards into the driving rain. "He said if you fail to decipher it before sunrise, the archives will not survive the night."`
  });

  const chapTwo = await createItem({
    projectId: pid,
    parentId: partOne.id,
    rootType: 'manuscript',
    type: 'folder',
    title: 'Chapter Two: Whispers in the Archives',
    sortOrder: 1
  });

  await createItem({
    projectId: pid,
    parentId: chapTwo.id,
    rootType: 'manuscript',
    type: 'document',
    title: 'Scene 1: The Dust of Ages',
    sortOrder: 0,
    synopsis: 'Julian visits the subterranean vault beneath the cathedral.',
    content: `# Scene 1: The Dust of Ages\n\nThe archive door groaned on its hinges. Rows of oak shelves stretched into the gloom, bearing centuries of parish ledgers, heraldic genealogies, and forgotten confessions.\n\nJulian placed his lantern on the mahogany desk and broke the amber wax seal.`
  });

  // Research Folder
  const charactersFolder = await createItem({
    projectId: pid,
    rootType: 'research',
    type: 'folder',
    title: 'Characters',
    sortOrder: 0
  });

  await createItem({
    projectId: pid,
    parentId: charactersFolder.id,
    rootType: 'research',
    type: 'document',
    title: 'Inspector Julian Vance',
    sortOrder: 0,
    content: `# Inspector Julian Vance\n\n- **Role:** Chief Investigator, Special Branch\n- **Age:** 38\n- **Appearance:** Tall, sharp angular features, grey eyes, always wears a dark woollen overcoat.\n- **Background:** Formerly of the Royal Engineers. Possesses a keen eye for architectural ciphers and mechanical locks.\n- **Motivation:** Unravelling the disappearance of his predecessor at St. Jude's.`
  });

  await createItem({
    projectId: pid,
    parentId: charactersFolder.id,
    rootType: 'research',
    type: 'document',
    title: 'The Prior of St. Jude’s',
    sortOrder: 1,
    content: `# Father Ignatius Cole\n\n- **Role:** Guardian of the Subterranean Vaults\n- **Temperament:** Austere, courteous, intensely protective of church records.\n- **Key Secret:** Holds the duplicate brass key to the lower catacombs.`
  });

  const worldFolder = await createItem({
    projectId: pid,
    rootType: 'research',
    type: 'folder',
    title: 'World & Setting',
    sortOrder: 1
  });

  await createItem({
    projectId: pid,
    parentId: worldFolder.id,
    rootType: 'research',
    type: 'document',
    title: 'St. Jude’s Cathedral & Catacombs',
    sortOrder: 0,
    content: `# St. Jude’s Cathedral\n\nConstructed in the 14th century on Roman foundations along the north bank of the Thames. Known for its Gothic arches and the labyrinthine crypts beneath the nave.`
  });

  return demoProject;
}
