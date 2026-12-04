/**
 * diff-snapshots.js - Line-by-line prose diff engine, pre-pull sync comparison,
 * and safe HTML diff renderer for Local Snapshots, GitHub Sync, and Local Folder Sync.
 */

import { calculateWordCount } from './editor.js';
import { slugify } from './sync-format.js';

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function splitLines(text = '') {
  const norm = String(text || '').replace(/\r\n/g, '\n');
  if (!norm) return [];
  return norm.split('\n');
}

/**
 * Compute an LCS line-by-line diff between oldText and newText.
 * Trims identical prefix/suffix lines first so typical prose edits stay very fast.
 * Falls back cleanly to a linear block diff only if the middle region exceeds the DP budget.
 */
export function computeLineDiff(oldText = '', newText = '') {
  const a = splitLines(oldText);
  const b = splitLines(newText);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);

  const ops = [];

  // Equal prefix
  for (let i = 0; i < prefix; i++) {
    ops.push({ type: 'equal', text: a[i], oldLine: i + 1, newLine: i + 1 });
  }

  const MAX_DP_CELLS = 250000;
  if (aMid.length === 0 && bMid.length === 0) {
    // Identical
  } else if (aMid.length * bMid.length <= MAX_DP_CELLS) {
    const m = aMid.length;
    const n = bMid.length;
    // Flat Int32Array LCS table for speed and low memory
    const dp = new Int32Array((m + 1) * (n + 1));
    const cols = n + 1;

    for (let i = m - 1; i >= 0; i--) {
      const rowOffset = i * cols;
      const nextRowOffset = (i + 1) * cols;
      for (let j = n - 1; j >= 0; j--) {
        if (aMid[i] === bMid[j]) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
        } else {
          const down = dp[nextRowOffset + j];
          const right = dp[rowOffset + j + 1];
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        ops.push({
          type: 'equal',
          text: aMid[i],
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1
        });
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
        ops.push({
          type: 'remove',
          text: aMid[i],
          oldLine: prefix + i + 1,
          newLine: null
        });
        i++;
      } else {
        ops.push({
          type: 'add',
          text: bMid[j],
          oldLine: null,
          newLine: prefix + j + 1
        });
        j++;
      }
    }
    while (i < m) {
      ops.push({ type: 'remove', text: aMid[i], oldLine: prefix + i + 1, newLine: null });
      i++;
    }
    while (j < n) {
      ops.push({ type: 'add', text: bMid[j], oldLine: null, newLine: prefix + j + 1 });
      j++;
    }
  } else {
    // Graceful linear fallback for massive edits
    for (let i = 0; i < aMid.length; i++) {
      ops.push({ type: 'remove', text: aMid[i], oldLine: prefix + i + 1, newLine: null });
    }
    for (let j = 0; j < bMid.length; j++) {
      ops.push({ type: 'add', text: bMid[j], oldLine: null, newLine: prefix + j + 1 });
    }
  }

  // Equal suffix
  const aSufStart = a.length - suffix;
  const bSufStart = b.length - suffix;
  for (let k = 0; k < suffix; k++) {
    ops.push({
      type: 'equal',
      text: a[aSufStart + k],
      oldLine: aSufStart + k + 1,
      newLine: bSufStart + k + 1
    });
  }

  let addedLines = 0;
  let removedLines = 0;
  let unchangedLines = 0;
  for (const op of ops) {
    if (op.type === 'add') addedLines++;
    else if (op.type === 'remove') removedLines++;
    else unchangedLines++;
  }

  return {
    ops,
    addedLines,
    removedLines,
    unchangedLines,
    hasChanges: addedLines > 0 || removedLines > 0
  };
}

/**
 * Render a line diff result into compact, XSS-safe unified diff HTML
 * showing changed lines plus surrounding context lines.
 */
export function renderDiffHtml(diffResult, { contextLines = 2, maxLines = 400 } = {}) {
  if (!diffResult || !diffResult.hasChanges) {
    return '<div class="diff-empty-msg">No text differences found.</div>';
  }

  const ops = diffResult.ops || [];
  const keep = new Uint8Array(ops.length);

  for (let i = 0; i < ops.length; i++) {
    if (ops[i].type !== 'equal') {
      const lo = Math.max(0, i - contextLines);
      const hi = Math.min(ops.length - 1, i + contextLines);
      for (let k = lo; k <= hi; k++) keep[k] = 1;
    }
  }

  const rows = [];
  let rendered = 0;
  let skipping = false;

  for (let i = 0; i < ops.length; i++) {
    if (!keep[i]) {
      if (!skipping) {
        rows.push('<div class="diff-line diff-line-hunk"><span class="diff-gutter">…</span><span class="diff-gutter">…</span><span class="diff-sign"></span><span class="diff-code">unchanged lines collapsed</span></div>');
        skipping = true;
      }
      continue;
    }
    skipping = false;

    if (rendered >= maxLines) {
      rows.push(`<div class="diff-line diff-line-hunk"><span class="diff-gutter"></span><span class="diff-gutter"></span><span class="diff-sign"></span><span class="diff-code">Diff truncated after ${maxLines} lines</span></div>`);
      break;
    }

    const op = ops[i];
    const cls = op.type === 'add' ? 'diff-line-add' : (op.type === 'remove' ? 'diff-line-remove' : 'diff-line-equal');
    const sign = op.type === 'add' ? '+' : (op.type === 'remove' ? '−' : ' ');
    const oldNo = op.oldLine != null ? String(op.oldLine) : '';
    const newNo = op.newLine != null ? String(op.newLine) : '';
    const textHtml = op.text ? escapeHtml(op.text) : '&nbsp;';

    rows.push(
      `<div class="diff-line ${cls}"><span class="diff-gutter">${oldNo}</span><span class="diff-gutter">${newNo}</span><span class="diff-sign">${sign}</span><span class="diff-code">${textHtml}</span></div>`
    );
    rendered++;
  }

  return `<div class="diff-viewer">${rows.join('')}</div>`;
}

/**
 * Flatten local IndexedDB items (Manuscript & Reference) into path-keyed entries for sync comparison.
 */
function flattenLocalDocs(items = []) {
  const docs = [];

  const walk = (rootType, rootLabel) => {
    const branch = items.filter(i => i.root_type === rootType);
    const recurse = (parentId, segments, slugSegments) => {
      const children = branch
        .filter(i => i.parent_id === parentId)
        .sort((a, b) => a.sort_order - b.sort_order);

      for (const child of children) {
        if (child.type === 'folder') {
          recurse(child.id, [...segments, child.title], [...slugSegments, slugify(child.title)]);
        } else {
          const pathLabel = [...segments, child.title].join(' / ');
          const matchKey = `${rootType}/${[...slugSegments, slugify(child.title)].join('/')}`;
          docs.push({
            id: child.id,
            rootType,
            title: child.title || 'Untitled',
            pathLabel,
            matchKey,
            content: (child.content || '').trim(),
            synopsis: (child.synopsis || '').trim(),
            status: child.status || 'Draft'
          });
        }
      }
    };
    recurse(null, [rootLabel], []);
  };

  walk('manuscript', 'Manuscript');
  walk('reference', 'Reference');
  return docs;
}

/**
 * Flatten incoming remote/disk trees ({ manuscript: [...], reference: [...] }) into path-keyed entries.
 */
function flattenIncomingTrees(trees = { manuscript: [], reference: [] }) {
  const docs = [];

  const walkNodes = (nodes, rootType, segments, slugSegments) => {
    for (const node of nodes || []) {
      if (node.type === 'folder') {
        walkNodes(
          node.children || [],
          rootType,
          [...segments, node.title],
          [...slugSegments, slugify(node.title)]
        );
      } else {
        const pathLabel = [...segments, node.title].join(' / ');
        const matchKey = `${rootType}/${[...slugSegments, slugify(node.title)].join('/')}`;
        docs.push({
          rootType,
          title: node.title || 'Untitled',
          pathLabel,
          matchKey,
          content: (node.content || '').trim(),
          synopsis: (node.synopsis || '').trim(),
          status: node.status || 'Draft'
        });
      }
    }
  };

  walkNodes(trees.manuscript, 'manuscript', ['Manuscript'], []);
  walkNodes(trees.reference, 'reference', ['Reference'], []);
  return docs;
}

/**
 * Compare current local Manuscript & Reference documents against incoming remote/disk trees
 * before executing a pull. Matches pages by hierarchical slug path.
 */
export function computeTreeSyncDiff(localItems = [], incomingTrees = { manuscript: [], reference: [] }) {
  const localDocs = flattenLocalDocs(localItems);
  const incomingDocs = flattenIncomingTrees(incomingTrees);

  const localByKey = new Map();
  for (const doc of localDocs) {
    // Disambiguate rare duplicate keys deterministically
    let key = doc.matchKey;
    let suffix = 2;
    while (localByKey.has(key)) {
      key = `${doc.matchKey}#${suffix++}`;
    }
    localByKey.set(key, doc);
  }

  const incomingByKey = new Map();
  for (const doc of incomingDocs) {
    let key = doc.matchKey;
    let suffix = 2;
    while (incomingByKey.has(key)) {
      key = `${doc.matchKey}#${suffix++}`;
    }
    incomingByKey.set(key, doc);
  }

  const added = [];
  const removed = [];
  const modified = [];
  let unchangedCount = 0;

  for (const [key, inc] of incomingByKey.entries()) {
    const loc = localByKey.get(key);
    if (!loc) {
      added.push({
        title: inc.title,
        pathLabel: inc.pathLabel,
        rootType: inc.rootType,
        words: calculateWordCount(inc.content),
        incoming: inc
      });
      continue;
    }

    const contentChanged = loc.content !== inc.content;
    const metaChanged = loc.title !== inc.title || loc.status !== inc.status || loc.synopsis !== inc.synopsis;

    if (!contentChanged && !metaChanged) {
      unchangedCount++;
    } else {
      const diff = computeLineDiff(loc.content, inc.content);
      const localWords = calculateWordCount(loc.content);
      const incomingWords = calculateWordCount(inc.content);
      modified.push({
        localId: loc.id,
        title: inc.title,
        pathLabel: inc.pathLabel,
        rootType: inc.rootType,
        localWords,
        incomingWords,
        wordDelta: incomingWords - localWords,
        metaChanged,
        contentChanged,
        diff,
        local: loc,
        incoming: inc
      });
    }
  }

  for (const [key, loc] of localByKey.entries()) {
    if (!incomingByKey.has(key)) {
      removed.push({
        localId: loc.id,
        title: loc.title,
        pathLabel: loc.pathLabel,
        rootType: loc.rootType,
        words: calculateWordCount(loc.content),
        local: loc
      });
    }
  }

  return {
    added,
    removed,
    modified,
    unchangedCount,
    hasChanges: added.length > 0 || removed.length > 0 || modified.length > 0
  };
}
