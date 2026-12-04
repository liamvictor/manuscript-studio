/**
 * sync-format.js - Shared Markdown front-matter, slugify, and manifest helpers
 * Used by both Desktop Local Folder Sync (fs-sync.js) and Direct GitHub Sync (github-sync.js)
 * so file layout, naming, and metadata serialisation never drift between backends.
 */

/**
 * Clean lowercase hyphenated slug for folder and file names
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

/**
 * Zero-padded 1-based numeric prefix (01, 02, ... 10, ...)
 */
export function padIndex(index) {
  const num = index + 1;
  return num < 10 ? `0${num}` : `${num}`;
}

/**
 * Turn a numbered slug segment (e.g. "01-chapter-one.md") into a readable title
 */
export function prettifySegmentTitle(segment = '') {
  return segment
    .replace(/^\d+-/, '')
    .replace(/\.md$/i, '')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim() || 'Untitled';
}

function escapeQuotedYaml(val) {
  return String(val)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, '\\n');
}

function unescapeQuotedYaml(val) {
  return String(val).replace(/\\(["\\n])/g, (_, ch) => {
    if (ch === 'n') return '\n';
    return ch;
  });
}

/**
 * Serialise an item's metadata (title, status, synopsis) as YAML front matter + Markdown body
 */
export function formatFrontMatter(item) {
  let out = '';
  if (item.title || item.synopsis || item.status) {
    out += `---\n`;
    if (item.title) out += `title: "${escapeQuotedYaml(item.title)}"\n`;
    if (item.status) out += `status: "${escapeQuotedYaml(item.status)}"\n`;
    if (item.synopsis) out += `synopsis: "${escapeQuotedYaml(item.synopsis)}"\n`;
    out += `---\n\n`;
  }
  out += (item.content || '');
  return out;
}

/**
 * Parse YAML front matter + Markdown body back into { title, status, synopsis, content }
 */
export function parseFrontMatter(rawText = '', fallbackTitle = 'Untitled') {
  let content = rawText;
  let title = fallbackTitle;
  let synopsis = '';
  let status = 'Draft';

  const fmMatch = rawText.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    content = fmMatch[2].replace(/^\r?\n/, '').trim();
    const fmLines = fmMatch[1].split(/\r?\n/);
    for (const line of fmLines) {
      const tMatch = line.match(/^title:\s*"(.*)"\s*$/);
      if (tMatch) title = unescapeQuotedYaml(tMatch[1]);
      const sMatch = line.match(/^status:\s*"(.*)"\s*$/);
      if (sMatch) status = unescapeQuotedYaml(sMatch[1]);
      const synMatch = line.match(/^synopsis:\s*"(.*)"\s*$/);
      if (synMatch) synopsis = unescapeQuotedYaml(synMatch[1]);
    }
  }

  return { title, status, synopsis, content };
}

/**
 * Collect exact folder titles keyed by relative path ("Manuscript/01-chapter-one")
 */
export function collectFolderTitles(items = []) {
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

  return folderTitles;
}

/**
 * Build a manuscript.json manifest object shared across disk and GitHub sync
 */
export function buildProjectManifest(project, items, { includeProjectId = false } = {}) {
  const manifest = {
    formatVersion: 1
  };
  if (includeProjectId) {
    manifest.projectId = project.id || null;
  }
  manifest.title = project.title || 'Untitled Project';
  manifest.author = project.author || 'Author';
  manifest.settings = project.settings || {};
  manifest.folders = collectFolderTitles(items);
  return manifest;
}
