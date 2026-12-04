/**
 * test-suite.js - Unit tests for editor, compiler, importer, and sync algorithms
 */

import assert from 'node:assert';
import fs from 'node:fs';
import {
  markdownToHtml,
  htmlToMarkdown,
  calculateWordCount,
  calculateStats,
  sanitizeUrl,
  normaliseInputUrl,
  renderDocMarkdown,
  splitMarkdownIntoGuideSections,
  applyMarkdownCommand,
  stripUnsafeHtmlForPaste,
  normalisePastedPlainText,
  buildCleanPasteHtml
} from './editor.js';
import {
  buildSearchRegex,
  findMatchesInText,
  replaceAllInText,
  replaceMatchAtIndex,
  searchProjectItems,
  renderHighlightedSnippetHtml
} from './find-replace.js';
import {
  DOCUMENT_STATUSES,
  getStatusMeta,
  calculateGoalProgress,
  calculateSessionProgress,
  summariseProjectStatuses
} from './inspector.js';
import {
  formatFrontMatter as sharedFormatFrontMatter,
  parseFrontMatter as sharedParseFrontMatter,
  buildProjectManifest
} from './sync-format.js';
import {
  computeLineDiff,
  renderDiffHtml,
  computeTreeSyncDiff
} from './diff-snapshots.js';
import {
  crc32,
  buildZipArchive,
  buildDocxArchive,
  buildEpubArchive
} from './zip-export.js';
import { rtfToMarkdown, parseMarkdownToTree, parseManuscriptFolderFiles, importProjectFromJson } from './importer.js';
import {
  slugify,
  sanitiseFolderName,
  formatDiskFrontMatter,
  parseDiskFrontMatter,
  buildDiskManifest,
  inspectDirectoryForManuscript,
  assessDirectoryForProject,
  writeProjectToDirectoryHandle,
  safeWriteProjectToDirectoryHandle,
  readTreesFromDirectory
} from './fs-sync.js';
import {
  parseRepoInput,
  normaliseBasePath,
  formatFrontMatter,
  parseFrontMatter,
  buildProjectFileMap,
  isManagedRepoPath,
  buildTreesFromRemoteFiles
} from './github-sync.js';
import { compileManuscript } from './compiler.js';

console.log('--- Running Manuscript Studio Unit Tests ---');

// 1. Slugify tests
assert.strictEqual(slugify('Chapter One: The Fog at Midnight'), 'chapter-one-the-fog-at-midnight');
assert.strictEqual(slugify("St. Jude's Bell Tower"), 'st-judes-bell-tower');
assert.strictEqual(slugify('*** Special Scene ???'), 'special-scene');
console.log('✓ Slugify tests passed');

// 2. Word count tests
const testText = 'The iron clapper struck the bell with a resonance that vibrated through Julian\'s chest.';
assert.strictEqual(calculateWordCount(testText), 14);
assert.strictEqual(calculateWordCount('# Heading\n\n**Bold** and *italic* text.'), 5);
const stats = calculateStats(testText);
assert.strictEqual(stats.words, 14);
assert.strictEqual(stats.readingTimeMinutes, 1);
console.log('✓ Word count and stats tests passed');

// 3. Markdown to HTML
const mdInput = '# Chapter 1\n\nFirst paragraph.\n\n***\n\nSecond paragraph with **bold** and *italic*.';
const htmlOutput = markdownToHtml(mdInput);
assert(htmlOutput.includes('<h1>Chapter 1</h1>'), 'Heading 1 missing');
assert(htmlOutput.includes('<p>First paragraph.</p>'), 'Paragraph 1 missing');
assert(htmlOutput.includes('<hr>'), 'HR divider missing');
assert(htmlOutput.includes('<strong>bold</strong>'), 'Bold tag missing');
assert(htmlOutput.includes('<em>italic</em>'), 'Italic tag missing');
console.log('✓ Markdown to HTML tests passed');

// 3b. Links: standard Markdown links, bare https:// auto-links, underscores, punctuation, and XSS safety
const linkMd = 'Visit [Example Docs](https://example.com/a_b_c) or https://example.org/wiki/Book_(novel). Ignore `https://code.example.com` and [bad](javascript:alert(1)).';
const linkHtml = markdownToHtml(linkMd);
assert(linkHtml.includes('<a href="https://example.com/a_b_c" target="_blank" rel="noopener noreferrer"'), 'Markdown link missing or mangled underscores');
assert(linkHtml.includes('>Example Docs</a>'), 'Markdown link label missing');
assert(linkHtml.includes('<a href="https://example.org/wiki/Book_(novel)" target="_blank" rel="noopener noreferrer"'), 'Bare https auto-link failed on balanced parens');
assert(linkHtml.includes('Book_(novel)</a>.'), 'Trailing full stop should stay outside auto-linked URL');
assert(linkHtml.includes('<code>https://code.example.com</code>'), 'Inline code URL should not be auto-linked');
assert(!linkHtml.includes('href="javascript:'), 'Unsafe javascript: URL must not be rendered as href');
assert.strictEqual(sanitizeUrl('javascript:alert(1)'), null);
assert.strictEqual(normaliseInputUrl('example.com/notes'), 'https://example.com/notes');
assert.strictEqual(normaliseInputUrl('javascript:alert(1)'), null);
assert.strictEqual(calculateWordCount('Read [my guide](https://example.com/very/long/url) now.'), 4);
console.log('✓ Link parsing, auto-linking, and sanitisation tests passed');

// 3c. Raw Markdown formatting helper tests
const boldRes = applyMarkdownCommand('Hello world', 6, 11, 'bold');
assert.strictEqual(boldRes.text, 'Hello **world**');
const unboldRes = applyMarkdownCommand(boldRes.text, boldRes.selStart, boldRes.selEnd, 'bold');
assert.strictEqual(unboldRes.text, 'Hello world', 'Bold command should toggle off when already wrapped');

const italicRes = applyMarkdownCommand('Hello world', 0, 5, 'italic');
assert.strictEqual(italicRes.text, '*Hello* world');

const h2Res = applyMarkdownCommand('Section Title\nBody', 3, 3, 'heading', '2');
assert.strictEqual(h2Res.text, '## Section Title\nBody');
const h1Res = applyMarkdownCommand(h2Res.text, 5, 5, 'heading', '1');
assert.strictEqual(h1Res.text, '# Section Title\nBody', 'Heading should replace existing heading level');
const paraRes = applyMarkdownCommand(h1Res.text, 5, 5, 'paragraph');
assert.strictEqual(paraRes.text, 'Section Title\nBody');

const ulRes = applyMarkdownCommand('One\nTwo', 0, 7, 'insertUnorderedList');
assert.strictEqual(ulRes.text, '- One\n- Two');
const olRes = applyMarkdownCommand('One\nTwo', 0, 7, 'insertOrderedList');
assert.strictEqual(olRes.text, '1. One\n2. Two');
const quoteRes = applyMarkdownCommand('Quoted line', 0, 11, 'blockquote');
assert.strictEqual(quoteRes.text, '> Quoted line');
const divRes = applyMarkdownCommand('Para one', 8, 8, 'scene-divider');
assert.strictEqual(divRes.text, 'Para one\n\n***\n');
console.log('✓ Raw Markdown formatting command tests passed');

// 4. RTF to Markdown
const rtfSample = '{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fnil Georgia;}}\\pard\\b Chapter One\\b0\\par\\par The cold mist enveloped London.\\par}';
const convertedRtf = rtfToMarkdown(rtfSample);
assert(convertedRtf.includes('Chapter One'), 'RTF title missing');
assert(convertedRtf.includes('The cold mist enveloped London.'), 'RTF body text missing');
console.log('✓ RTF to Markdown tests passed');

// 5. Markdown heading splitter
const bookRaw = `# Chapter One: The Fog\n\n## Scene 1: Arrival\n\nJulian arrived at dawn.\n\n## Scene 2: The Letter\n\nA sealed letter waited.\n\n# Chapter Two: Shadows\n\nNight fell fast.`;
const tree = parseMarkdownToTree(bookRaw, 'Book.md');
assert.strictEqual(tree.length, 2, 'Should detect 2 chapters');
assert.strictEqual(tree[0].title, 'Chapter One: The Fog');
assert.strictEqual(tree[0].children.length, 2, 'Chapter One should have 2 scenes');
assert.strictEqual(tree[0].children[0].title, 'Scene 1: Arrival');
assert.strictEqual(tree[0].children[1].title, 'Scene 2: The Letter');
assert.strictEqual(tree[1].title, 'Chapter Two: Shadows');
console.log('✓ Markdown heading splitter tests passed');

// 6. Compiler tests
const mockProject = {
  title: 'The Shadow of St. Jude’s',
  author: 'A. C. Croft'
};
const mockItems = [
  { id: '1', title: 'Chapter One', type: 'folder', depth: 0, content: '' },
  { id: '2', title: 'Scene 1', type: 'document', depth: 1, content: 'Julian looked down.' },
  { id: '3', title: 'Scene 2', type: 'document', depth: 1, content: 'The bells rang.' }
];

const compiledMd = compileManuscript({
  project: mockProject,
  selectedItems: mockItems,
  format: 'markdown'
});
assert(compiledMd.includes('# The Shadow of St. Jude’s'), 'Markdown title page missing');
assert(compiledMd.includes('# Chapter One'), 'Chapter folder heading missing');
assert(compiledMd.includes('Julian looked down.'), 'Scene 1 missing');
assert(compiledMd.includes('* * *'), 'Scene divider missing');

const compiledHtml = compileManuscript({
  project: mockProject,
  selectedItems: mockItems,
  format: 'html'
});
assert(compiledHtml.includes('<h1 class="book-title">The Shadow of St. Jude’s</h1>'), 'HTML book title missing');
assert(compiledHtml.includes('Julian looked down.'), 'HTML scene text missing');
assert(compiledHtml.includes('text-indent: 0;'), 'Paragraph indent should default to off in compiled HTML');

const compiledIndentedHtml = compileManuscript({
  project: { ...mockProject, settings: { paragraph_indent: true } },
  selectedItems: mockItems,
  format: 'html'
});
assert(compiledIndentedHtml.includes('text-indent: 1.5em;'), 'Paragraph indent should apply when enabled in project settings');

console.log('✓ Compiler tests passed');

// 7. Direct GitHub Sync tests
assert.deepStrictEqual(parseRepoInput('alice/my-novel'), { owner: 'alice', repo: 'my-novel' });
assert.deepStrictEqual(parseRepoInput('https://github.com/alice/my-novel.git'), { owner: 'alice', repo: 'my-novel' });
assert.strictEqual(parseRepoInput('not-a-repo'), null);
assert.strictEqual(normaliseBasePath('/books/novel-1/'), 'books/novel-1');

const fmRaw = formatFrontMatter({ title: 'Page 1: "Intro"', status: 'Draft', synopsis: 'Opening', content: '# Hello\n\nBody text.' });
const fmParsed = parseFrontMatter(fmRaw, 'Fallback');
assert.strictEqual(fmParsed.title, 'Page 1: "Intro"');
assert.strictEqual(fmParsed.status, 'Draft');
assert.strictEqual(fmParsed.synopsis, 'Opening');
assert.strictEqual(fmParsed.content, '# Hello\n\nBody text.');

const ghProject = { id: 'p1', title: 'Test Book', author: 'L. Author', settings: {} };
const ghItems = [
  { id: 'f1', parent_id: null, root_type: 'manuscript', type: 'folder', title: 'Chapter 1: Dawn', sort_order: 0 },
  { id: 'd1', parent_id: 'f1', root_type: 'manuscript', type: 'document', title: 'Page 1: Opening', content: 'Lorem ipsum.', synopsis: 'Start', status: 'Draft', sort_order: 0 },
  { id: 'r1', parent_id: null, root_type: 'reference', type: 'folder', title: 'Outline', sort_order: 0 },
  { id: 'rd1', parent_id: 'r1', root_type: 'reference', type: 'document', title: 'Master Outline', content: '- Beat 1', sort_order: 0 },
  { id: 'x1', parent_id: null, root_type: 'rubbish', type: 'document', title: 'Discarded', content: 'Ignore me', sort_order: 0 }
];
const fileMap = buildProjectFileMap(ghProject, ghItems, 'books/book-1');
assert(fileMap.has('books/book-1/Manuscript/01-chapter-1-dawn/01-page-1-opening.md'), 'Manuscript file missing');
assert(fileMap.has('books/book-1/Reference/01-outline/01-master-outline.md'), 'Reference file missing');
assert(fileMap.has('books/book-1/manuscript.json'), 'Manifest missing');
assert(!Array.from(fileMap.keys()).some(k => k.includes('discarded')), 'Rubbish item must not be synced to GitHub');
assert.strictEqual(isManagedRepoPath('books/book-1/Manuscript/01-chapter-1-dawn/01-page-1-opening.md', 'books/book-1'), true);
assert.strictEqual(isManagedRepoPath('.gitignore', 'books/book-1'), false);
assert.strictEqual(isManagedRepoPath('books/other-book/README.md', 'books/book-1'), false);

const manifestObj = JSON.parse(fileMap.get('books/book-1/manuscript.json'));
const remoteEntries = Array.from(fileMap.entries())
  .filter(([p]) => p.endsWith('.md') && !p.endsWith('README.md'))
  .map(([p, content]) => ({ relPath: p.slice('books/book-1/'.length), content }));
const rebuilt = buildTreesFromRemoteFiles(remoteEntries, manifestObj);
assert.strictEqual(rebuilt.manuscript.length, 1);
assert.strictEqual(rebuilt.manuscript[0].title, 'Chapter 1: Dawn');
assert.strictEqual(rebuilt.manuscript[0].children[0].title, 'Page 1: Opening');
assert.strictEqual(rebuilt.manuscript[0].children[0].content, 'Lorem ipsum.');
assert.strictEqual(rebuilt.reference.length, 1);
assert.strictEqual(rebuilt.reference[0].title, 'Outline');
assert.strictEqual(rebuilt.reference[0].children[0].title, 'Master Outline');
console.log('✓ Direct GitHub Sync tests passed');

// 7b. Local Folder Sync (manifest, inspection, write/read round-trip)
function createMockDirHandle(name = 'root') {
  const map = new Map();
  const handle = {
    kind: 'directory',
    name,
    async isSameEntry(other) {
      return other === handle;
    },
    async getDirectoryHandle(childName, opts = {}) {
      if (map.has(childName) && map.get(childName).kind === 'directory') {
        return map.get(childName);
      }
      if (opts.create) {
        const sub = createMockDirHandle(childName);
        map.set(childName, sub);
        return sub;
      }
      throw new Error(`Directory not found: ${childName}`);
    },
    async getFileHandle(childName, opts = {}) {
      if (map.has(childName) && map.get(childName).kind === 'file') {
        return map.get(childName);
      }
      if (opts.create) {
        let content = '';
        const fh = {
          kind: 'file',
          name: childName,
          async getFile() {
            return { text: async () => content };
          },
          async createWritable() {
            return {
              async write(str) { content = String(str); },
              async close() {}
            };
          }
        };
        map.set(childName, fh);
        return fh;
      }
      throw new Error(`File not found: ${childName}`);
    },
    async removeEntry(childName) {
      map.delete(childName);
    },
    async *entries() {
      for (const [k, v] of map.entries()) {
        yield [k, v];
      }
    }
  };
  return handle;
}

const emptyMockDir = createMockDirHandle('empty-folder');
const emptyInspect = await inspectDirectoryForManuscript(emptyMockDir);
assert.strictEqual(emptyInspect.hasExistingContent, false, 'Empty folder must report no existing content');
assert.strictEqual(emptyInspect.totalFiles, 0);

const diskFmRaw = formatDiskFrontMatter({
  title: 'Short Text: "Pitch"',
  status: 'Revised',
  synopsis: 'Brief summary',
  content: '# Heading\n\nBody copy.'
});
const diskFmParsed = parseDiskFrontMatter(diskFmRaw, 'Fallback');
assert.strictEqual(diskFmParsed.title, 'Short Text: "Pitch"');
assert.strictEqual(diskFmParsed.status, 'Revised');
assert.strictEqual(diskFmParsed.synopsis, 'Brief summary');
assert.strictEqual(diskFmParsed.content, '# Heading\n\nBody copy.');

const diskProject = { id: 'p_disk', title: 'Croner-i Product & Service Library', author: 'Croner-i', settings: {} };
const diskItems = [
  { id: 'df1', parent_id: null, root_type: 'manuscript', type: 'folder', title: 'Tax', sort_order: 0 },
  { id: 'df2', parent_id: 'df1', root_type: 'manuscript', type: 'folder', title: 'Tax, Audit & Accounting', sort_order: 0 },
  { id: 'dd1', parent_id: 'df2', root_type: 'manuscript', type: 'document', title: 'Short Text', content: '# Short Copy', synopsis: 'Pitch', status: 'Final', sort_order: 0 },
  { id: 'dr1', parent_id: null, root_type: 'reference', type: 'folder', title: 'Outline & Tracker', sort_order: 0 },
  { id: 'drd1', parent_id: 'dr1', root_type: 'reference', type: 'document', title: 'Service Directory', content: '| Service |', sort_order: 0 },
  { id: 'dx1', parent_id: null, root_type: 'rubbish', type: 'document', title: 'Deleted Note', content: 'Skip', sort_order: 0 }
];

const diskManifest = buildDiskManifest(diskProject, diskItems);
assert.strictEqual(diskManifest.projectId, 'p_disk', 'Manifest must record projectId');
assert.strictEqual(diskManifest.folders['Manuscript/01-tax/01-tax-audit-accounting'], 'Tax, Audit & Accounting');
assert.strictEqual(diskManifest.folders['Reference/01-outline-tracker'], 'Outline & Tracker');

const populatedMockDir = createMockDirHandle('croneri-services');
await writeProjectToDirectoryHandle(populatedMockDir, diskProject, diskItems);

const populatedInspect = await inspectDirectoryForManuscript(populatedMockDir);
assert.strictEqual(populatedInspect.hasExistingContent, true, 'Populated folder must report existing content');
assert.strictEqual(populatedInspect.hasManifest, true);
assert.strictEqual(populatedInspect.manifestProjectId, 'p_disk');
assert.strictEqual(populatedInspect.manifestTitle, 'Croner-i Product & Service Library');
assert.strictEqual(populatedInspect.manuscriptFiles, 1);
assert.strictEqual(populatedInspect.referenceFiles, 1);

const pulledFromDisk = await readTreesFromDirectory(populatedMockDir);
assert.strictEqual(pulledFromDisk.manifest.title, 'Croner-i Product & Service Library');
assert.strictEqual(pulledFromDisk.manuscript[0].title, 'Tax');
assert.strictEqual(pulledFromDisk.manuscript[0].children[0].title, 'Tax, Audit & Accounting');
assert.strictEqual(pulledFromDisk.manuscript[0].children[0].children[0].title, 'Short Text');
assert.strictEqual(pulledFromDisk.manuscript[0].children[0].children[0].status, 'Final');
assert.strictEqual(pulledFromDisk.manuscript[0].children[0].children[0].synopsis, 'Pitch');
assert.strictEqual(pulledFromDisk.reference[0].title, 'Outline & Tracker');
assert.strictEqual(pulledFromDisk.fileCount, 2);
console.log('✓ Local Folder Sync (manifest, inspection & round-trip) tests passed');

// 7b-ii. Multi-project folder protection, workspace detection & safe push guard
assert.strictEqual(sanitiseFolderName('My Second Book / Draft 1'), 'My-Second-Book-Draft-1');
assert.strictEqual(sanitiseFolderName('..', 'Fallback Book'), 'fallback-book');
assert.strictEqual(sanitiseFolderName('.hidden-folder', 'Visible'), 'hidden-folder');

const secondProject = { id: 'p_second', title: 'Second Novel', author: 'L. Author', settings: {} };
const secondItems = [
  { id: 'sf1', parent_id: null, root_type: 'manuscript', type: 'folder', title: 'Chapter 1', sort_order: 0 },
  { id: 'sd1', parent_id: 'sf1', root_type: 'manuscript', type: 'document', title: 'Opening', content: 'Brand new novel text.', sort_order: 0 }
];
const knownIds = new Set(['p_disk', 'p_second']);

// 1. Swapping to Project B and targeting Project A's folder must be blocked & leave Project A untouched
const mismatchAssess = await assessDirectoryForProject(populatedMockDir, secondProject, {
  otherLinks: [{ projectId: 'p_disk', title: diskProject.title, handle: populatedMockDir }],
  allProjectIds: knownIds
});
assert.strictEqual(mismatchAssess.matchStatus, 'different-project');
assert.strictEqual(mismatchAssess.conflictReason, 'linked-to-other-project');
assert.strictEqual(mismatchAssess.strictBlock, true);
assert.strictEqual(mismatchAssess.otherProjectTitle, 'Croner-i Product & Service Library');

const blockedPush = await safeWriteProjectToDirectoryHandle(populatedMockDir, secondProject, secondItems, {
  otherLinks: [{ projectId: 'p_disk', title: diskProject.title, handle: populatedMockDir }],
  allProjectIds: knownIds
});
assert.strictEqual(blockedPush.success, false, 'Pushing Project B into Project A folder must be blocked');
assert.strictEqual(blockedPush.conflict, 'different-project');
const verifyUnchanged = await readTreesFromDirectory(populatedMockDir);
assert.strictEqual(verifyUnchanged.manifest.title, 'Croner-i Product & Service Library', 'Project A manifest must remain intact');
assert.strictEqual(verifyUnchanged.manuscript[0].title, 'Tax', 'Project A files must not be overwritten');

// 2. Even if Project A was unlinked, manifest.projectId mismatch must still strictly block Project B
const unlinkedMismatch = await assessDirectoryForProject(populatedMockDir, secondProject, {
  otherLinks: [],
  allProjectIds: knownIds
});
assert.strictEqual(unlinkedMismatch.matchStatus, 'different-project');
assert.strictEqual(unlinkedMismatch.conflictReason, 'manifest-project-id-mismatch');
assert.strictEqual(unlinkedMismatch.strictBlock, true);

// 3. Same project after renaming still matches by projectId (no false positive!)
const renamedDiskProject = { ...diskProject, title: 'Croner-i Renamed Library' };
const renamedAssess = await assessDirectoryForProject(populatedMockDir, renamedDiskProject, {
  otherLinks: [],
  allProjectIds: knownIds
});
assert.strictEqual(renamedAssess.matchStatus, 'same-project', 'Renaming the same project must still match by projectId');

// 4. Legacy manifest without projectId and different title blocks with non-strict warning
const legacyDir = createMockDirHandle('legacy-book');
const legacyManifestFh = await legacyDir.getFileHandle('manuscript.json', { create: true });
const legacyW = await legacyManifestFh.createWritable();
await legacyW.write(JSON.stringify({ formatVersion: 1, title: 'First Book', folders: {} }));
await legacyW.close();
const legacyAssess = await assessDirectoryForProject(legacyDir, secondProject, {
  otherLinks: [],
  allProjectIds: knownIds
});
assert.strictEqual(legacyAssess.matchStatus, 'different-project');
assert.strictEqual(legacyAssess.conflictReason, 'manifest-title-mismatch');
assert.strictEqual(legacyAssess.strictBlock, false);

// 5. Same novel synced from a second computer (unknown external projectId, matching title) matches as same-project
const secondPcProject = { id: 'p_pc2', title: 'Croner-i Product & Service Library', author: 'Croner-i', settings: {} };
const secondPcAssess = await assessDirectoryForProject(populatedMockDir, secondPcProject, {
  otherLinks: [],
  allProjectIds: new Set(['p_pc2'])
});
assert.strictEqual(secondPcAssess.matchStatus, 'same-project', 'Same title with external projectId from another PC should be recognised');

// 6. Parent workspace containing sibling project folder is detected as parent-workspace & suggests subfolder
const workspaceRoot = createMockDirHandle('my-books');
const siblingDir = await workspaceRoot.getDirectoryHandle('croneri-services', { create: true });
await writeProjectToDirectoryHandle(siblingDir, diskProject, diskItems);
const workspaceAssess = await assessDirectoryForProject(workspaceRoot, secondProject, {
  otherLinks: [{ projectId: 'p_disk', title: diskProject.title, handle: siblingDir }],
  allProjectIds: knownIds
});
assert.strictEqual(workspaceAssess.matchStatus, 'parent-workspace');
assert.deepStrictEqual(workspaceAssess.siblingProjects, ['croneri-services']);
assert.strictEqual(workspaceAssess.suggestedSubfolderName, 'second-novel');
assert.strictEqual(workspaceAssess.suggestedSubfolderExists, false);

// Creating the suggested subfolder for Project B keeps Project A's sibling folder untouched
const secondSubDir = await workspaceRoot.getDirectoryHandle(workspaceAssess.suggestedSubfolderName, { create: true });
const subPush = await safeWriteProjectToDirectoryHandle(secondSubDir, secondProject, secondItems, {
  otherLinks: [{ projectId: 'p_disk', title: diskProject.title, handle: siblingDir }],
  allProjectIds: knownIds
});
assert.strictEqual(subPush.success, true);
assert.strictEqual((await readTreesFromDirectory(secondSubDir)).manifest.title, 'Second Novel');
assert.strictEqual((await readTreesFromDirectory(siblingDir)).manifest.title, 'Croner-i Product & Service Library');

// 7. Non-empty folder with unrelated files is detected as non-empty-other; empty folder (or .git only) is empty
const miscDir = createMockDirHandle('documents');
const noteFh = await miscDir.getFileHandle('notes.txt', { create: true });
const noteW = await noteFh.createWritable();
await noteW.write('hello');
await noteW.close();
const miscAssess = await assessDirectoryForProject(miscDir, secondProject, {
  otherLinks: [],
  allProjectIds: knownIds
});
assert.strictEqual(miscAssess.matchStatus, 'non-empty-other');

const freshGitDir = createMockDirHandle('fresh-git-repo');
await freshGitDir.getDirectoryHandle('.git', { create: true });
const freshGitAssess = await assessDirectoryForProject(freshGitDir, secondProject, {
  otherLinks: [],
  allProjectIds: knownIds
});
assert.strictEqual(freshGitAssess.matchStatus, 'empty', 'Folder with only hidden .git metadata should be treated as empty');
console.log('✓ Multi-project local folder protection & workspace detection tests passed');

// 7c. Local Manuscript Studio Folder importer tests
const folderUploadMap = new Map([
  ['croneri-services/README.md', '# Ignored readme'],
  ['croneri-services/.git/HEAD', 'ref: refs/heads/main'],
  ['croneri-services/manuscript.json', JSON.stringify({
    formatVersion: 1,
    title: 'Croner-i Product & Service Library',
    author: 'Croner-i',
    settings: { target_words: 50000 },
    folders: {
      'Manuscript/01-tax': 'Tax',
      'Manuscript/01-tax/01-tax-audit-and-accounting': 'Tax, Audit & Accounting',
      'Manuscript/02-compliance': 'Compliance',
      'Manuscript/02-compliance/03-cqc-care-pro': 'CQC Care Pro',
      'Reference/01-outline': 'Outline & Tracker'
    }
  })],
  ['croneri-services/Manuscript/01-tax/01-tax-audit-and-accounting/01-short-text.md', '---\ntitle: "Short Text"\nstatus: "Draft"\nsynopsis: "Elevator pitch"\n---\n# Short Copy\n\nBody text.'],
  ['croneri-services/Manuscript/02-compliance/03-cqc-care-pro/01-short-text.md', '---\ntitle: "Short Text"\nstatus: "Final"\n---\n# CQC Copy'],
  ['croneri-services/Reference/01-outline/01-tracker.md', '# Tracker\n\nAll services.']
]);

const parsedFolder = await parseManuscriptFolderFiles(folderUploadMap);
assert.strictEqual(parsedFolder.title, 'Croner-i Product & Service Library');
assert.strictEqual(parsedFolder.author, 'Croner-i');
assert.strictEqual(parsedFolder.fileCount, 3);
assert.strictEqual(parsedFolder.manifestApplied, true);
assert.strictEqual(parsedFolder.manuscriptItems.length, 2);
assert.strictEqual(parsedFolder.manuscriptItems[0].title, 'Tax');
assert.strictEqual(parsedFolder.manuscriptItems[0].children[0].title, 'Tax, Audit & Accounting');
assert.strictEqual(parsedFolder.manuscriptItems[0].children[0].children[0].synopsis, 'Elevator pitch');
assert.strictEqual(parsedFolder.manuscriptItems[1].children[0].title, 'CQC Care Pro');
assert.strictEqual(parsedFolder.manuscriptItems[1].children[0].children[0].status, 'Final');
assert.strictEqual(parsedFolder.referenceItems[0].title, 'Outline & Tracker');

await assert.rejects(
  () => importProjectFromJson(folderUploadMap.get('croneri-services/manuscript.json')),
  /folder manifest/i,
  'Passing manuscript.json to JSON backup restore should give a helpful manifest hint'
);
console.log('✓ Manuscript Studio Folder importer tests passed');

// 8. Bundled Markdown documentation renderer tests
for (const docFile of ['github-sync-guide.md', 'user-guide.md', 'sync-architecture.md', 'readme.md']) {
  const rawDoc = fs.readFileSync(new URL(`./${docFile}`, import.meta.url), 'utf8');
  const rendered = renderDocMarkdown(rawDoc);
  assert(rendered.includes('<h1>'), `${docFile} should render H1 heading`);
  if (docFile === 'github-sync-guide.md' || docFile === 'sync-architecture.md' || docFile === 'user-guide.md') {
    assert(rendered.includes('<table class="doc-table">'), `${docFile} should render Markdown tables`);
  }
  if (docFile === 'github-sync-guide.md') {
    assert(rendered.includes('data-doc-file="user-guide.md"'), 'Cross-doc link to user-guide.md missing in github-sync-guide.md');
    assert(rendered.includes('data-doc-file="sync-architecture.md"'), 'Cross-doc link to sync-architecture.md missing in github-sync-guide.md');
    assert(rendered.includes('<pre><code>'), 'Fenced diagram block missing in github-sync-guide.md');
  }
  if (docFile === 'user-guide.md') {
    assert(rendered.includes('data-doc-file="github-sync-guide.md"'), 'Cross-doc link to github-sync-guide.md missing');
    assert(rendered.includes('data-doc-file="sync-architecture.md"'), 'Cross-doc link to sync-architecture.md missing');
    assert(rendered.includes('<pre><code>'), 'Fenced code block missing in user-guide.md');
  }
}

// 9. Built-in Studio Guides Markdown section splitter tests
const userGuideMd = fs.readFileSync(new URL('./user-guide.md', import.meta.url), 'utf8');
const splitUserGuide = splitMarkdownIntoGuideSections(userGuideMd, {
  docKey: 'user-guide.md',
  fallbackTitle: 'Complete User Guide'
});
assert.strictEqual(splitUserGuide.docKey, 'user-guide.md');
assert.strictEqual(splitUserGuide.sections.length, 8, 'user-guide.md should split into 8 sections');
assert.strictEqual(splitUserGuide.sections[0].id, 'guide:user-guide.md:0');
assert(splitUserGuide.sections[0].title.includes('Quick Start'), 'First user-guide section should be Quick Start');
assert(splitUserGuide.intro.includes('Manuscript Studio'), 'user-guide intro should be preserved');

const ghGuideMd = fs.readFileSync(new URL('./github-sync-guide.md', import.meta.url), 'utf8');
const splitGhGuide = splitMarkdownIntoGuideSections(ghGuideMd, {
  docKey: 'github-sync-guide.md',
  fallbackTitle: 'GitHub Sync Guide'
});
assert.strictEqual(splitGhGuide.sections.length, 8, 'github-sync-guide.md should split into 8 sections');
assert(splitGhGuide.sections[1].title.includes('Branches'), 'Second GitHub guide section should cover Branches');
assert(splitGhGuide.sections[4].title.includes('Merging'), 'Fifth GitHub guide section should cover Merging');
assert(!splitGhGuide.sections[0].markdown.endsWith('---'), 'Trailing horizontal rule should be trimmed from guide sections');

const fencedEdgeCase = splitMarkdownIntoGuideSections(
  '# Sample\n\nIntro line\n\n## Section One\n\n```\n## Not A Heading Inside Code\n```\n\nStill section one.\n\n## Section Two\n\nDone.',
  { docKey: 'sample.md', fallbackTitle: 'Sample' }
);
assert.strictEqual(fencedEdgeCase.sections.length, 2, 'Headings inside fenced code blocks must not split sections');
assert(fencedEdgeCase.sections[0].markdown.includes('## Not A Heading Inside Code'));

const noH2Fallback = splitMarkdownIntoGuideSections('# Only Title\n\nJust a paragraph.', {
  docKey: 'flat.md',
  fallbackTitle: 'Flat'
});
assert.strictEqual(noH2Fallback.sections.length, 1, 'Docs without ## headings should fall back to one section');

console.log('✓ Bundled Markdown documentation & guide section splitter tests passed');

// 10. Underline round-trip, XSS safety, and rich-text paste sanitisation tests
const ulRendered = markdownToHtml('Normal <u>underlined</u>, `<u>code</u>`, and <u onclick="alert(1)">unsafe</u>.');
assert(ulRendered.includes('<u>underlined</u>'), 'Safe <u> underline tag should render as <u>');
assert(ulRendered.includes('<code>&lt;u&gt;code&lt;/u&gt;</code>'), '<u> inside inline code must stay literal');
assert(!ulRendered.includes('<u onclick='), '<u> with attributes must stay escaped to prevent XSS');
assert.strictEqual(calculateWordCount('<u>underlined</u> re<u>do</u>'), 2, 'Inline HTML tags should not split words');

const compiledPlainUnderline = compileManuscript({
  project: mockProject,
  selectedItems: [{ id: 'u1', title: 'S1', type: 'document', depth: 1, content: 'A <u>crucial</u> clue.' }],
  format: 'text'
});
assert(compiledPlainUnderline.includes('A crucial clue.'), 'Plain text export should strip <u> tags');

// Lightweight DOM node mock to test htmlToMarkdown in Node
globalThis.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
const mockEl = (tag, attrs = {}, children = []) => ({
  nodeType: 1,
  tagName: tag.toUpperCase(),
  childNodes: children,
  children: children.filter(c => c.nodeType === 1),
  getAttribute: (k) => attrs[k] || null
});
const mockText = (textContent) => ({ nodeType: 3, textContent });

const mockCanvas = mockEl('div', {}, [
  mockEl('p', {}, [
    mockText('Hello '),
    mockEl('u', {}, [mockText('world')]),
    mockText(' and '),
    mockEl('span', { style: 'font-weight: 700; text-decoration: underline;' }, [mockText('styled')])
  ])
]);
const roundTrippedMd = htmlToMarkdown(mockCanvas);
assert(roundTrippedMd.includes('<u>world</u>'), 'htmlToMarkdown must preserve <u> tags');
assert(roundTrippedMd.includes('<u>**styled**</u>'), 'htmlToMarkdown should preserve bold/underline from pasted span styles');

const dirtyPaste = '<!-- comment --><script>alert(1)</script><style>.x{color:red}</style><p style="font-family:Calibri">Clean text</p>';
const strippedPaste = stripUnsafeHtmlForPaste(dirtyPaste);
assert(!strippedPaste.includes('alert(1)'), 'Scripts must be stripped from pasted HTML');
assert(!strippedPaste.includes('.x{color:red}'), 'Styles must be stripped from pasted HTML');
assert(strippedPaste.includes('Clean text'), 'Content text must be kept');
assert.strictEqual(normalisePastedPlainText('One\r\n\r\n\r\nTwo\u00A0three'), 'One\n\nTwo three');
assert.strictEqual(buildCleanPasteHtml('inline **bold** word'), 'inline <strong>bold</strong> word');
assert(buildCleanPasteHtml('Line one\n\nLine two').includes('<p>Line one</p>'));
console.log('✓ Underline round-trip and rich-text paste sanitisation tests passed');

// 11. Shared sync-format.js multi-line front matter & manifest parity tests
const multiLineItem = {
  title: 'Scene "Two" \\ Return',
  status: 'First Revision',
  synopsis: 'Line one of synopsis.\nLine two with "quotes" and \\ slash.',
  content: 'Body paragraph.'
};
const fmShared = sharedFormatFrontMatter(multiLineItem);
assert.strictEqual(fmShared, formatDiskFrontMatter(multiLineItem), 'Disk and shared front matter must be identical');
assert.strictEqual(fmShared, formatFrontMatter(multiLineItem), 'GitHub and shared front matter must be identical');
const parsedShared = sharedParseFrontMatter(fmShared, 'Fallback');
assert.strictEqual(parsedShared.title, multiLineItem.title);
assert.strictEqual(parsedShared.status, 'First Revision');
assert.strictEqual(parsedShared.synopsis, multiLineItem.synopsis, 'Multi-line synopsis with escapes must round-trip cleanly');
assert.strictEqual(parsedShared.content, 'Body paragraph.');
const builtManifest = buildProjectManifest(ghProject, ghItems, { includeProjectId: true });
assert.strictEqual(builtManifest.projectId, 'p1');
assert.strictEqual(builtManifest.folders['Manuscript/01-chapter-1-dawn'], 'Chapter 1: Dawn');
console.log('✓ Shared sync-format.js parity and multi-line front matter tests passed');

// 12. Find & Replace engine tests (find-replace.js)
const sampleProse = 'The cat sat on the caterpillar mat.\nA CAT watched from the wall.\nPrice: $100.';
const ciHits = findMatchesInText(sampleProse, 'cat', { caseSensitive: false });
assert.strictEqual(ciHits.matches.length, 3, 'Case-insensitive search should match cat, caterpillar, and CAT');

const csWholeHits = findMatchesInText(sampleProse, 'cat', { caseSensitive: true, wholeWord: true });
assert.strictEqual(csWholeHits.matches.length, 1, 'Case-sensitive whole-word search should only match lowercase whole "cat"');
assert.strictEqual(csWholeHits.matches[0].lineNumber, 1);

const badRegex = buildSearchRegex('[unclosed', { useRegex: true });
assert(badRegex.error && !badRegex.regex, 'Invalid regex must return an error without throwing');

const zeroLenRes = findMatchesInText('abc', 'a*', { useRegex: true });
assert.strictEqual(zeroLenRes.error, null, 'Zero-length regex matches must terminate safely');
assert.strictEqual(zeroLenRes.matches.length, 1);

const literalRep = replaceAllInText('Cost is $100 and $100.', '$100', '$200 ($&)', { useRegex: false });
assert.strictEqual(literalRep.count, 2);
assert.strictEqual(literalRep.text, 'Cost is $200 ($&) and $200 ($&).', 'Literal replace must not interpret regex $ tokens');

const regexRep = replaceAllInText('Alice Smith; Bob Jones', '(\\w+) (\\w+)', '$2, $1', { useRegex: true });
assert.strictEqual(regexRep.count, 2);
assert.strictEqual(regexRep.text, 'Smith, Alice; Jones, Bob');

assert.strictEqual(replaceMatchAtIndex('Hello world', 6, 5, 'London'), 'Hello London');

const projSearchItems = [
  { id: 'c1', parent_id: null, root_type: 'manuscript', type: 'folder', title: 'Chapter 1', sort_order: 0 },
  { id: 'p1', parent_id: 'c1', root_type: 'manuscript', type: 'document', title: 'Opening', content: 'Julian met Mara at St. Jude.', sort_order: 0 },
  { id: 'r1', parent_id: null, root_type: 'reference', type: 'document', title: 'Characters', content: 'Julian: archivist.\nJulian carries a lantern.', sort_order: 0 },
  { id: 't1', parent_id: null, root_type: 'rubbish', type: 'document', title: 'Cut Scene', content: 'Julian deleted scene.', sort_order: 0 }
];
const projHits = searchProjectItems(projSearchItems, 'Julian', { includeManuscript: true, includeReference: true });
assert.strictEqual(projHits.matchedDocuments, 2, 'Rubbish items must be excluded from project-wide search');
assert.strictEqual(projHits.totalMatches, 3);
assert.strictEqual(projHits.results[0].pathLabel, 'Manuscript / Chapter 1');
assert.strictEqual(projHits.results[1].pathLabel, 'Reference');

const highlightedSnippet = renderHighlightedSnippetHtml({
  snippet: 'Use <b>Julian</b> now',
  snippetMatchStart: 7,
  snippetMatchEnd: 13
});
assert(highlightedSnippet.includes('&lt;b&gt;<mark class="find-snippet-hit">Julian</mark>&lt;/b&gt;'), 'Snippet renderer must escape HTML safely');
console.log('✓ Find & Replace engine tests passed');

// 13. Document Inspector & Word-Count Goals tests (inspector.js)
assert(DOCUMENT_STATUSES.length >= 6);
assert.strictEqual(getStatusMeta('First Revision').tone, 'revision');
assert.strictEqual(getStatusMeta('Beta Ready').tone, 'custom');

const g1 = calculateGoalProgress(12500, 50000);
assert.strictEqual(g1.percent, 25);
assert.strictEqual(g1.remaining, 37500);
assert.strictEqual(g1.isComplete, false);

const gDone = calculateGoalProgress(55000, 50000);
assert.strictEqual(gDone.percent, 100);
assert.strictEqual(gDone.rawPercent, 110);
assert.strictEqual(gDone.remaining, 0);
assert.strictEqual(gDone.isComplete, true);

const gZero = calculateGoalProgress(1000, 0);
assert.strictEqual(gZero.percent, 0);
assert.strictEqual(gZero.isComplete, false);

const sess = calculateSessionProgress(10750, 10000, 1000);
assert.strictEqual(sess.delta, 750);
assert.strictEqual(sess.percent, 75);
assert.strictEqual(sess.isComplete, false);

const statusSummary = summariseProjectStatuses([
  { id: '1', root_type: 'manuscript', type: 'document', status: 'Draft' },
  { id: '2', root_type: 'manuscript', type: 'document', status: 'Final' },
  { id: '3', root_type: 'manuscript', type: 'document', status: 'Final' },
  { id: '4', root_type: 'manuscript', type: 'folder', status: 'Draft' },
  { id: '5', root_type: 'reference', type: 'document', status: 'Notes' },
  { id: '6', root_type: 'rubbish', type: 'document', status: 'Draft' }
]);
assert.strictEqual(statusSummary.totalDocuments, 3);
assert.strictEqual(statusSummary.breakdown.find(b => b.label === 'Final').count, 2);
assert.strictEqual(statusSummary.breakdown.find(b => b.label === 'Draft').count, 1);
console.log('✓ Document Inspector and Word-Count Goals tests passed');

// 14. PWA cache, HTML wiring, and version consistency integrity checks
const swSrc = fs.readFileSync(new URL('./sw.js', import.meta.url), 'utf8');
for (const mod of [
  'app.js',
  'db.js',
  'editor.js',
  'sync-format.js',
  'fs-sync.js',
  'github-sync.js',
  'importer.js',
  'compiler.js',
  'zip-export.js',
  'find-replace.js',
  'inspector.js',
  'diff-snapshots.js',
  'typography.js',
  'guides.js'
]) {
  assert(swSrc.includes(`./${mod}`), `Service Worker sw.js must cache ./${mod}`);
}
const indexHtml = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');
for (const reqId of [
  'btn-toggle-sidebar',
  'sidebar-backdrop',
  'btn-find-replace',
  'find-replace-bar',
  'btn-focus-mode',
  'btn-exit-focus',
  'btn-toggle-inspector',
  'inspector-sidebar',
  'goal-status-indicator',
  'inspector-snapshots-section',
  'btn-take-snapshot',
  'btn-project-snapshots',
  'inspector-snapshots-list'
]) {
  assert(indexHtml.includes(`id="${reqId}"`), `index.html missing required element id="${reqId}"`);
}
const appSrc = fs.readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const appVerMatch = appSrc.match(/export const APP_VERSION = '([^']+)'/);
assert(appVerMatch, 'APP_VERSION missing in app.js');
assert(indexHtml.includes(`>v${appVerMatch[1]}<`), `index.html version badge must match APP_VERSION (${appVerMatch[1]})`);

// 15. Split-screen secondary item selection & document split-open wiring checks
assert(appSrc.includes("splitOpenBtn.title = 'Open in Split Screen (Right Pane)'"), 'Navigator documents/folders must provide a Split Screen button');
assert(appSrc.includes('bindPaneActivation(paneSecondary'), 'Whole secondary pane must activate on click/focus (including read-only Guides)');

// Load pickDefaultSecondaryItem via minimal browser globals
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.window = { addEventListener: () => {}, innerWidth: 1280, innerHeight: 800 };
globalThis.document = { addEventListener: () => {}, documentElement: { setAttribute: () => {}, style: { setProperty: () => {} } } };
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux' }, configurable: true });
const { pickDefaultSecondaryItem } = await import('./app.js');

const splitTestItems = [
  { id: 'f1', root_type: 'manuscript', type: 'folder', title: 'Ch 1' },
  { id: 'd1', root_type: 'manuscript', type: 'document', title: 'Scene 1' },
  { id: 'd2', root_type: 'manuscript', type: 'document', title: 'Scene 2' },
  { id: 'r1', root_type: 'reference', type: 'document', title: 'Outline' },
  { id: 'x1', root_type: 'rubbish', type: 'document', title: 'Deleted' }
];
assert.strictEqual(pickDefaultSecondaryItem(splitTestItems, 'd1').id, 'r1', 'Should prefer Reference doc distinct from primary');
assert.strictEqual(pickDefaultSecondaryItem(splitTestItems, 'r1').id, 'd1', 'Should pick a Manuscript doc when primary is already the Reference doc');
assert.strictEqual(
  pickDefaultSecondaryItem(splitTestItems.filter(i => i.root_type !== 'reference'), 'd1').id,
  'd2',
  'Should pick second Manuscript doc rather than folder or rubbish'
);
console.log('✓ PWA cache, HTML wiring, split-screen targeting, and version checks passed');

// 16. Line Diff & Pre-Pull Tree Sync Diff tests (diff-snapshots.js)
const diffIdentical = computeLineDiff('Line 1\nLine 2', 'Line 1\nLine 2');
assert.strictEqual(diffIdentical.hasChanges, false);
assert.strictEqual(diffIdentical.addedLines, 0);
assert.strictEqual(diffIdentical.removedLines, 0);

const diffEdits = computeLineDiff('Opening line.\nOld middle line.\nClosing line.', 'Opening line.\nNew middle line.\nExtra line.\nClosing line.');
assert.strictEqual(diffEdits.hasChanges, true);
assert.strictEqual(diffEdits.removedLines, 1);
assert.strictEqual(diffEdits.addedLines, 2);
const diffHtml = renderDiffHtml(computeLineDiff('Safe <script>old</script>', 'Safe <b>new</b>'));
assert(!diffHtml.includes('<script>'), 'Diff HTML renderer must escape tags safely');
assert(diffHtml.includes('diff-line-add') && diffHtml.includes('diff-line-remove'));

const localSyncItems = [
  { id: 'ch1', parent_id: null, root_type: 'manuscript', type: 'folder', title: 'Chapter 1', sort_order: 0 },
  { id: 'sc1', parent_id: 'ch1', root_type: 'manuscript', type: 'document', title: 'Opening', content: 'Old text here.', status: 'Draft', synopsis: '', sort_order: 0 },
  { id: 'sc2', parent_id: 'ch1', root_type: 'manuscript', type: 'document', title: 'Local Only', content: 'Unsynced scene.', status: 'Draft', synopsis: '', sort_order: 1 },
  { id: 'rf1', parent_id: null, root_type: 'reference', type: 'document', title: 'Notes', content: 'Same notes.', status: 'Notes', synopsis: '', sort_order: 0 }
];
const incomingSyncTrees = {
  manuscript: [
    {
      type: 'folder',
      title: 'Chapter 1',
      children: [
        { type: 'document', title: 'Opening', content: 'Revised text here with more words.', status: 'Draft', synopsis: '' },
        { type: 'document', title: 'Remote Scene', content: 'Added from phone.', status: 'Draft', synopsis: '' }
      ]
    }
  ],
  reference: [
    { type: 'document', title: 'Notes', content: 'Same notes.', status: 'Notes', synopsis: '' }
  ]
};
const treeDiff = computeTreeSyncDiff(localSyncItems, incomingSyncTrees);
assert.strictEqual(treeDiff.hasChanges, true);
assert.strictEqual(treeDiff.added.length, 1);
assert.strictEqual(treeDiff.added[0].title, 'Remote Scene');
assert.strictEqual(treeDiff.modified.length, 1);
assert.strictEqual(treeDiff.modified[0].title, 'Opening');
assert(treeDiff.modified[0].wordDelta > 0);
assert.strictEqual(treeDiff.removed.length, 1);
assert.strictEqual(treeDiff.removed[0].title, 'Local Only');
assert.strictEqual(treeDiff.unchangedCount, 1);
console.log('✓ Line diff and pre-pull sync diff tests passed');

// 17. Zero-dependency ZIP, DOCX (.docx), and EPUB (.epub) archive exporter tests (zip-export.js)
assert.strictEqual(crc32(new TextEncoder().encode('123456789')), 0xcbf43926, 'CRC-32 must match IEEE 802.3 check vector');
const simpleZip = buildZipArchive([{ name: 'hello.txt', data: 'Hello Manuscript Studio' }]);
assert.strictEqual(simpleZip[0], 0x50); // 'P'
assert.strictEqual(simpleZip[1], 0x4b); // 'K'
assert.strictEqual(simpleZip[2], 0x03);
assert.strictEqual(simpleZip[3], 0x04);

const exportTestItems = [
  { id: '1', title: 'Chapter One: Storm & Glass', type: 'folder', depth: 0, content: '' },
  { id: '2', title: 'Scene 1', type: 'document', depth: 1, content: 'Julian read **bold**, *italic*, <u>underlined</u>, and [a link](https://example.com/a?x=1&y=2).\n\n> A quote.\n\n- Item A\n- Item B' },
  { id: '3', title: 'Scene 2', type: 'document', depth: 1, content: 'Final scene with `code`.' }
];
const docxBytes = compileManuscript({
  project: { title: 'Storm & Glass <Draft>', author: 'A. C. Croft', settings: { paragraph_indent: true } },
  selectedItems: exportTestItems,
  format: 'docx'
});
assert(docxBytes instanceof Uint8Array && docxBytes.length > 1000, 'DOCX export should return a non-empty Uint8Array');
const docxAsText = new TextDecoder().decode(docxBytes);
assert(docxAsText.includes('word/document.xml'), 'DOCX must contain word/document.xml');
assert(docxAsText.includes('word/styles.xml'), 'DOCX must contain word/styles.xml');
assert(docxAsText.includes('https://example.com/a?x=1&amp;y=2'), 'DOCX rels must XML-escape hyperlink URLs');
assert(docxAsText.includes('<w:u w:val="single"/>'), 'DOCX must emit underline run formatting');

const epubBytes = compileManuscript({
  project: { title: 'Storm & Glass <Draft>', author: 'A. C. Croft', settings: { paragraph_indent: false } },
  selectedItems: exportTestItems,
  format: 'epub'
});
assert(epubBytes instanceof Uint8Array && epubBytes.length > 1000, 'EPUB export should return a non-empty Uint8Array');
const epubAsText = new TextDecoder().decode(epubBytes);
assert(epubAsText.includes('application/epub+zip'), 'EPUB must include uncompressed mimetype entry');
assert(epubAsText.includes('OEBPS/content.opf'), 'EPUB must include OEBPS/content.opf');
assert(epubAsText.includes('OEBPS/nav.xhtml'), 'EPUB must include EPUB 3 navigation document');
assert(epubAsText.includes('OEBPS/toc.ncx'), 'EPUB must include EPUB 2 NCX fallback');
assert(typeof buildDocxArchive === 'function' && typeof buildEpubArchive === 'function');
console.log('✓ Zero-dependency ZIP, DOCX (.docx), and EPUB (.epub) export tests passed');
console.log('--- ALL UNIT TESTS COMPLETED SUCCESSFULLY ---');
