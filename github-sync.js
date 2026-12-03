/**
 * github-sync.js - Direct GitHub REST & Git Data API Synchronisation
 * Works across desktop and mobile browsers (PC, Mac, Linux, iOS, Android)
 * without requiring a backend server or the File System Access API.
 */

import {
  getItemsByProject,
  saveItem,
  createItem,
  deleteItemPermanently,
  updateProject,
  getGitHubConfig,
  saveGitHubConfig
} from './db.js';
import { slugify } from './fs-sync.js';

const GITHUB_API = 'https://api.github.com';

// -------------------------------------------------------------
// Pure Helpers (Exported for Unit Testing)
// -------------------------------------------------------------

export function parseRepoInput(raw = '') {
  const trimmed = raw.trim().replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s]+)$/i);
  if (urlMatch) {
    return { owner: urlMatch[1], repo: urlMatch[2] };
  }

  const shortMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (shortMatch) {
    return { owner: shortMatch[1], repo: shortMatch[2] };
  }

  return null;
}

export function normaliseBasePath(raw = '') {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

function padIndex(index) {
  const num = index + 1;
  return num < 10 ? `0${num}` : `${num}`;
}

export function formatFrontMatter(item) {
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

export function parseFrontMatter(rawText = '', fallbackTitle = 'Untitled') {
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

function joinPath(basePath, relPath) {
  const cleanBase = normaliseBasePath(basePath);
  return cleanBase ? `${cleanBase}/${relPath}` : relPath;
}

/**
 * Build a deterministic map of repo-relative file paths -> UTF-8 file contents
 * for a project's Manuscript and Reference trees (Rubbish is excluded).
 */
export function buildProjectFileMap(project, items, basePath = '') {
  const files = new Map();
  const folderTitles = {};

  function walkBranch(branchItems, parentId, dirPrefix) {
    const children = branchItems
      .filter(i => i.parent_id === parentId)
      .sort((a, b) => a.sort_order - b.sort_order);

    for (let idx = 0; idx < children.length; idx++) {
      const item = children[idx];
      const prefix = padIndex(idx);
      const slug = slugify(item.title);

      if (item.type === 'folder') {
        const folderRelPath = `${dirPrefix}/${prefix}-${slug}`;
        folderTitles[folderRelPath] = item.title;
        walkBranch(branchItems, item.id, folderRelPath);
      } else {
        const fileRelPath = `${dirPrefix}/${prefix}-${slug}.md`;
        files.set(joinPath(basePath, fileRelPath), formatFrontMatter(item));
      }
    }
  }

  const manuscriptItems = items.filter(i => i.root_type === 'manuscript');
  const referenceItems = items.filter(i => i.root_type === 'reference');

  walkBranch(manuscriptItems, null, 'Manuscript');
  walkBranch(referenceItems, null, 'Reference');

  const manifest = {
    formatVersion: 1,
    title: project.title || 'Untitled Project',
    author: project.author || 'Author',
    settings: project.settings || {},
    folders: folderTitles
  };

  files.set(joinPath(basePath, 'manuscript.json'), JSON.stringify(manifest, null, 2) + '\n');

  const readmeContent = `# ${project.title || 'Untitled Project'}\n\n*Author: ${project.author || 'Author'}*\n\nSynchronised from **Manuscript Studio**. Chapters and pages are stored as clean Markdown under \`Manuscript/\` and \`Reference/\`.\n`;
  files.set(joinPath(basePath, 'README.md'), readmeContent);

  return files;
}

export function isManagedRepoPath(repoPath, basePath = '') {
  const cleanBase = normaliseBasePath(basePath);
  const rel = cleanBase
    ? (repoPath.startsWith(`${cleanBase}/`) ? repoPath.slice(cleanBase.length + 1) : null)
    : repoPath;

  if (!rel) return false;
  return (
    rel === 'README.md' ||
    rel === 'manuscript.json' ||
    rel.startsWith('Manuscript/') ||
    rel.startsWith('Reference/')
  );
}

export function prettifySegmentTitle(segment = '') {
  return segment
    .replace(/^\d+-/, '')
    .replace(/\.md$/i, '')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim() || 'Untitled';
}

/**
 * Convert an array of { relPath, content } entries (relative to basePath)
 * into structured trees for Manuscript and Reference roots.
 */
export function buildTreesFromRemoteFiles(entries, manifest = null) {
  const folderTitles = (manifest && manifest.folders) || {};
  const roots = {
    manuscript: new Map(),
    reference: new Map()
  };

  const sorted = [...entries].sort((a, b) =>
    a.relPath.localeCompare(b.relPath, undefined, { numeric: true })
  );

  for (const entry of sorted) {
    const parts = entry.relPath.split('/');
    if (parts.length < 2) continue;

    const top = parts[0];
    let rootKey = null;
    if (top === 'Manuscript') rootKey = 'manuscript';
    else if (top === 'Reference' || top === 'Research') rootKey = 'reference';
    else continue;

    if (!entry.relPath.toLowerCase().endsWith('.md')) continue;

    const rootMap = roots[rootKey];
    let currentMap = rootMap;
    let accumPath = top;

    // Create/find intermediate folders
    for (let i = 1; i < parts.length - 1; i++) {
      const seg = parts[i];
      accumPath = `${accumPath}/${seg}`;
      if (!currentMap.has(seg)) {
        const exactTitle = folderTitles[accumPath] || prettifySegmentTitle(seg);
        currentMap.set(seg, {
          type: 'folder',
          key: seg,
          title: exactTitle,
          children: new Map()
        });
      }
      currentMap = currentMap.get(seg).children;
    }

    const fileSeg = parts[parts.length - 1];
    const fallbackTitle = prettifySegmentTitle(fileSeg);
    const parsed = parseFrontMatter(entry.content, fallbackTitle);

    currentMap.set(fileSeg, {
      type: 'document',
      key: fileSeg,
      title: parsed.title,
      status: parsed.status,
      synopsis: parsed.synopsis,
      content: parsed.content
    });
  }

  function mapToOrderedArray(nodeMap) {
    return Array.from(nodeMap.values())
      .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }))
      .map(node => ({
        type: node.type,
        title: node.title,
        status: node.status || 'Draft',
        synopsis: node.synopsis || '',
        content: node.content || '',
        children: node.children ? mapToOrderedArray(node.children) : []
      }));
  }

  return {
    manuscript: mapToOrderedArray(roots.manuscript),
    reference: mapToOrderedArray(roots.reference)
  };
}

// -------------------------------------------------------------
// Base64 UTF-8 Helpers (Browser & Node Safe)
// -------------------------------------------------------------

function encodeUtf8Base64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decodeUtf8Base64(b64) {
  const clean = (b64 || '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

// -------------------------------------------------------------
// GitHub REST API Client
// -------------------------------------------------------------

async function githubRequest(path, { method = 'GET', token, body = null, fetchImpl = fetch } = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetchImpl(`${GITHUB_API}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  });

  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  return { ok: res.ok, status: res.status, data };
}

function encodeBranchRef(branch) {
  return branch.split('/').map(encodeURIComponent).join('/');
}

/**
 * Verify token, repository access, and branch status
 */
export async function testGitHubConnection(config, { fetchImpl = fetch } = {}) {
  const { owner, repo, branch = 'main', token } = config;
  if (!owner || !repo || !token) {
    return { ok: false, message: 'Please enter a repository (owner/repo) and a Personal Access Token.' };
  }

  const repoRes = await githubRequest(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
    token,
    fetchImpl
  });

  if (!repoRes.ok) {
    if (repoRes.status === 401) {
      return { ok: false, message: 'Authentication failed (401). Please check your Personal Access Token.' };
    }
    if (repoRes.status === 404) {
      return { ok: false, message: `Repository "${owner}/${repo}" was not found or your token lacks access to it.` };
    }
    return { ok: false, message: repoRes.data?.message || `GitHub returned HTTP ${repoRes.status}.` };
  }

  const canPush = repoRes.data?.permissions ? Boolean(repoRes.data.permissions.push) : true;
  if (!canPush) {
    return { ok: false, message: 'Token has read-only access. Grant "Contents: Read and write" permission to push changes.' };
  }

  const refRes = await githubRequest(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeBranchRef(branch)}`,
    { token, fetchImpl }
  );

  if (refRes.ok) {
    return {
      ok: true,
      branchExists: true,
      emptyRepo: false,
      defaultBranch: repoRes.data.default_branch || 'main',
      headSha: refRes.data.object.sha,
      message: `Connected to ${owner}/${repo} (branch: ${branch}).`
    };
  }

  if (refRes.status === 409) {
    return {
      ok: true,
      branchExists: false,
      emptyRepo: true,
      defaultBranch: repoRes.data.default_branch || 'main',
      message: `Connected to empty repository ${owner}/${repo}. Your first push will initialise branch "${branch}".`
    };
  }

  if (refRes.status === 404) {
    return {
      ok: true,
      branchExists: false,
      emptyRepo: false,
      defaultBranch: repoRes.data.default_branch || 'main',
      message: `Connected to ${owner}/${repo}. Branch "${branch}" does not exist yet and will be created on first push.`
    };
  }

  return { ok: false, message: refRes.data?.message || `Could not inspect branch "${branch}" (HTTP ${refRes.status}).` };
}

/**
 * Push active project to GitHub as a single clean atomic commit
 */
export async function pushProjectToGitHub(
  project,
  configOverride = null,
  { commitMessage = '', force = false, onProgress = null, fetchImpl = fetch } = {}
) {
  const config = configOverride || (await getGitHubConfig(project.id));
  if (!config || !config.owner || !config.repo || !config.token) {
    return { success: false, message: 'GitHub sync is not configured for this project.' };
  }

  const { owner, repo, token } = config;
  const branch = (config.branch || 'main').trim() || 'main';
  const basePath = normaliseBasePath(config.basePath || '');
  const repoSlug = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  if (onProgress) onProgress('Checking remote branch…');

  let refRes = await githubRequest(`/repos/${repoSlug}/git/ref/heads/${encodeBranchRef(branch)}`, {
    token,
    fetchImpl
  });

  // Handle brand-new empty repository (409) by bootstrapping an initial commit via Contents API
  if (refRes.status === 409) {
    if (onProgress) onProgress(`Initialising empty repository on "${branch}"…`);
    const bootstrapPath = joinPath(basePath, 'README.md');
    const bootstrapRes = await githubRequest(`/repos/${repoSlug}/contents/${bootstrapPath.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'PUT',
      token,
      fetchImpl,
      body: {
        message: `Initialise ${project.title || 'Manuscript'}`,
        content: encodeUtf8Base64(`# ${project.title || 'Manuscript'}\n`),
        branch
      }
    });
    if (!bootstrapRes.ok) {
      return { success: false, message: bootstrapRes.data?.message || 'Failed to initialise empty repository.' };
    }
    refRes = await githubRequest(`/repos/${repoSlug}/git/ref/heads/${encodeBranchRef(branch)}`, {
      token,
      fetchImpl
    });
  } else if (refRes.status === 404) {
    // Non-empty repo, branch doesn't exist yet -> create branch from default branch
    if (onProgress) onProgress(`Creating branch "${branch}"…`);
    const repoInfo = await githubRequest(`/repos/${repoSlug}`, { token, fetchImpl });
    if (!repoInfo.ok) {
      return { success: false, message: repoInfo.data?.message || 'Unable to read repository details.' };
    }
    const defaultBranch = repoInfo.data.default_branch || 'main';
    const defRefRes = await githubRequest(`/repos/${repoSlug}/git/ref/heads/${encodeBranchRef(defaultBranch)}`, {
      token,
      fetchImpl
    });
    if (!defRefRes.ok) {
      return { success: false, message: defRefRes.data?.message || `Unable to locate default branch "${defaultBranch}".` };
    }
    const createRefRes = await githubRequest(`/repos/${repoSlug}/git/refs`, {
      method: 'POST',
      token,
      fetchImpl,
      body: {
        ref: `refs/heads/${branch}`,
        sha: defRefRes.data.object.sha
      }
    });
    if (!createRefRes.ok) {
      return { success: false, message: createRefRes.data?.message || `Unable to create branch "${branch}".` };
    }
    refRes = { ok: true, status: 200, data: createRefRes.data };
  }

  if (!refRes.ok) {
    return { success: false, message: refRes.data?.message || `Unable to read branch "${branch}" (HTTP ${refRes.status}).` };
  }

  const remoteHeadSha = refRes.data.object.sha;

  // Conflict check: warn if remote moved ahead since our last pull/push
  if (!force && config.lastSyncedSha && config.lastSyncedSha !== remoteHeadSha) {
    return {
      success: false,
      conflict: true,
      remoteSha: remoteHeadSha,
      message: `Remote branch "${branch}" has newer commits (${remoteHeadSha.slice(0, 7)}) than your last sync (${config.lastSyncedSha.slice(0, 7)}). Pull the latest changes first to avoid overwriting edits from another device or collaborator.`
    };
  }

  // Fetch parent commit and existing tree so unrelated repo files (.gitignore, LICENSE, other books) are preserved
  const commitRes = await githubRequest(`/repos/${repoSlug}/git/commits/${remoteHeadSha}`, { token, fetchImpl });
  if (!commitRes.ok) {
    return { success: false, message: commitRes.data?.message || 'Could not inspect latest commit.' };
  }
  const baseTreeSha = commitRes.data.tree.sha;

  const existingTreeRes = await githubRequest(`/repos/${repoSlug}/git/trees/${baseTreeSha}?recursive=1`, {
    token,
    fetchImpl
  });
  if (!existingTreeRes.ok) {
    return { success: false, message: existingTreeRes.data?.message || 'Could not inspect repository file tree.' };
  }

  const items = await getItemsByProject(project.id);
  const fileMap = buildProjectFileMap(project, items, basePath);

  if (onProgress) onProgress(`Uploading ${fileMap.size} files…`);

  // Create blobs in small parallel batches
  const fileEntries = Array.from(fileMap.entries());
  const uploadedTreeEntries = [];
  const BATCH_SIZE = 6;

  for (let i = 0; i < fileEntries.length; i += BATCH_SIZE) {
    const batch = fileEntries.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async ([path, content]) => {
        const blobRes = await githubRequest(`/repos/${repoSlug}/git/blobs`, {
          method: 'POST',
          token,
          fetchImpl,
          body: { content, encoding: 'utf-8' }
        });
        if (!blobRes.ok) {
          throw new Error(blobRes.data?.message || `Failed to upload ${path}`);
        }
        return {
          path,
          mode: '100644',
          type: 'blob',
          sha: blobRes.data.sha
        };
      })
    );
    uploadedTreeEntries.push(...results);
  }

  // Preserve all existing blobs outside our managed Manuscript/Reference/README/manuscript.json paths
  const preservedEntries = (existingTreeRes.data.tree || [])
    .filter(entry => entry.type === 'blob' && !isManagedRepoPath(entry.path, basePath))
    .map(entry => ({
      path: entry.path,
      mode: entry.mode,
      type: 'blob',
      sha: entry.sha
    }));

  if (onProgress) onProgress('Creating Git commit…');

  const newTreeRes = await githubRequest(`/repos/${repoSlug}/git/trees`, {
    method: 'POST',
    token,
    fetchImpl,
    body: {
      tree: [...preservedEntries, ...uploadedTreeEntries]
    }
  });
  if (!newTreeRes.ok) {
    return { success: false, message: newTreeRes.data?.message || 'Failed to create Git tree.' };
  }

  const pageCount = items.filter(i => (i.root_type === 'manuscript' || i.root_type === 'reference') && i.type === 'document').length;
  const finalMessage = commitMessage.trim() || `Update "${project.title || 'Manuscript'}" (${pageCount} pages)`;

  const newCommitRes = await githubRequest(`/repos/${repoSlug}/git/commits`, {
    method: 'POST',
    token,
    fetchImpl,
    body: {
      message: finalMessage,
      tree: newTreeRes.data.sha,
      parents: [remoteHeadSha]
    }
  });
  if (!newCommitRes.ok) {
    return { success: false, message: newCommitRes.data?.message || 'Failed to create Git commit.' };
  }

  const updateRefRes = await githubRequest(`/repos/${repoSlug}/git/refs/heads/${encodeBranchRef(branch)}`, {
    method: 'PATCH',
    token,
    fetchImpl,
    body: {
      sha: newCommitRes.data.sha,
      force: false
    }
  });
  if (!updateRefRes.ok) {
    return { success: false, message: updateRefRes.data?.message || 'Failed to update branch pointer.' };
  }

  const updatedConfig = {
    ...config,
    branch,
    basePath,
    lastSyncedSha: newCommitRes.data.sha,
    lastSyncedAt: Date.now()
  };
  await saveGitHubConfig(project.id, updatedConfig);

  if (onProgress) onProgress('GitHub push complete');
  return {
    success: true,
    commitSha: newCommitRes.data.sha,
    fileCount: fileMap.size,
    message: `Pushed ${fileMap.size} files to ${owner}/${repo} (${branch} @ ${newCommitRes.data.sha.slice(0, 7)}).`
  };
}

/**
 * Pull latest Manuscript & Reference files from GitHub into the active project
 * (preserves local Rubbish items).
 */
export async function pullProjectFromGitHub(
  project,
  configOverride = null,
  { onProgress = null, fetchImpl = fetch } = {}
) {
  const config = configOverride || (await getGitHubConfig(project.id));
  if (!config || !config.owner || !config.repo || !config.token) {
    return { success: false, message: 'GitHub sync is not configured for this project.' };
  }

  const { owner, repo, token } = config;
  const branch = (config.branch || 'main').trim() || 'main';
  const basePath = normaliseBasePath(config.basePath || '');
  const repoSlug = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  if (onProgress) onProgress(`Fetching ${owner}/${repo} (${branch})…`);

  const refRes = await githubRequest(`/repos/${repoSlug}/git/ref/heads/${encodeBranchRef(branch)}`, {
    token,
    fetchImpl
  });
  if (!refRes.ok) {
    if (refRes.status === 409 || refRes.status === 404) {
      return { success: false, message: `Branch "${branch}" has no commits yet. Push your project first.` };
    }
    return { success: false, message: refRes.data?.message || `Unable to read branch "${branch}".` };
  }

  const remoteHeadSha = refRes.data.object.sha;
  const commitRes = await githubRequest(`/repos/${repoSlug}/git/commits/${remoteHeadSha}`, { token, fetchImpl });
  if (!commitRes.ok) {
    return { success: false, message: commitRes.data?.message || 'Could not load remote commit.' };
  }

  const treeRes = await githubRequest(`/repos/${repoSlug}/git/trees/${commitRes.data.tree.sha}?recursive=1`, {
    token,
    fetchImpl
  });
  if (!treeRes.ok) {
    return { success: false, message: treeRes.data?.message || 'Could not list repository files.' };
  }

  const stripBase = (fullPath) => {
    if (!basePath) return fullPath;
    return fullPath.startsWith(`${basePath}/`) ? fullPath.slice(basePath.length + 1) : null;
  };

  const blobsToFetch = [];
  let manifestBlob = null;

  for (const entry of treeRes.data.tree || []) {
    if (entry.type !== 'blob') continue;
    const rel = stripBase(entry.path);
    if (!rel) continue;

    if (rel === 'manuscript.json') {
      manifestBlob = entry;
    } else if (
      rel.toLowerCase().endsWith('.md') &&
      (rel.startsWith('Manuscript/') || rel.startsWith('Reference/') || rel.startsWith('Research/'))
    ) {
      blobsToFetch.push({ relPath: rel, sha: entry.sha });
    }
  }

  if (blobsToFetch.length === 0 && !manifestBlob) {
    return {
      success: false,
      message: `No Manuscript/ or Reference/ Markdown files were found${basePath ? ` under "${basePath}"` : ''} on branch "${branch}".`
    };
  }

  if (onProgress) onProgress(`Downloading ${blobsToFetch.length} Markdown files…`);

  let manifest = null;
  if (manifestBlob) {
    const mRes = await githubRequest(`/repos/${repoSlug}/git/blobs/${manifestBlob.sha}`, { token, fetchImpl });
    if (mRes.ok && mRes.data?.content) {
      try {
        manifest = JSON.parse(decodeUtf8Base64(mRes.data.content));
      } catch {
        manifest = null;
      }
    }
  }

  const remoteEntries = [];
  const BATCH_SIZE = 6;
  for (let i = 0; i < blobsToFetch.length; i += BATCH_SIZE) {
    const batch = blobsToFetch.slice(i, i + BATCH_SIZE);
    const downloaded = await Promise.all(
      batch.map(async (item) => {
        const bRes = await githubRequest(`/repos/${repoSlug}/git/blobs/${item.sha}`, { token, fetchImpl });
        if (!bRes.ok) {
          throw new Error(bRes.data?.message || `Failed to download ${item.relPath}`);
        }
        return {
          relPath: item.relPath,
          content: decodeUtf8Base64(bRes.data.content)
        };
      })
    );
    remoteEntries.push(...downloaded);
  }

  const trees = buildTreesFromRemoteFiles(remoteEntries, manifest);

  // Replace existing Manuscript and Reference items (keep Rubbish untouched)
  const existingItems = await getItemsByProject(project.id);
  const rootItemsToRemove = existingItems.filter(
    i => (i.root_type === 'manuscript' || i.root_type === 'reference') && i.parent_id === null
  );
  for (const item of rootItemsToRemove) {
    await deleteItemPermanently(item.id);
  }
  // Clean up any orphaned non-rubbish items just in case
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

  await insertNodes('manuscript', null, trees.manuscript);
  await insertNodes('reference', null, trees.reference);

  // Update project title/author/settings if manifest provided them
  if (manifest && (manifest.title || manifest.author || manifest.settings)) {
    const updatedProj = {
      ...project,
      title: manifest.title || project.title,
      author: manifest.author || project.author,
      settings: manifest.settings
        ? { ...(project.settings || {}), ...manifest.settings }
        : project.settings
    };
    await updateProject(updatedProj);
  }

  await saveGitHubConfig(project.id, {
    ...config,
    branch,
    basePath,
    lastSyncedSha: remoteHeadSha,
    lastSyncedAt: Date.now()
  });

  if (onProgress) onProgress('GitHub pull complete');
  return {
    success: true,
    commitSha: remoteHeadSha,
    fileCount: remoteEntries.length,
    message: `Pulled ${remoteEntries.length} files from ${owner}/${repo} (${branch} @ ${remoteHeadSha.slice(0, 7)}).`
  };
}
