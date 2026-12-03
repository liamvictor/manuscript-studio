/**
 * test-suite.js - Unit tests for editor, compiler, importer, and sync algorithms
 */

import assert from 'node:assert';
import { markdownToHtml, htmlToMarkdown, calculateWordCount, calculateStats, sanitizeUrl, normaliseInputUrl } from './editor.js';
import { rtfToMarkdown, parseMarkdownToTree } from './importer.js';
import { slugify } from './fs-sync.js';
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

console.log('✓ Compiler tests passed');
console.log('--- ALL UNIT TESTS COMPLETED SUCCESSFULLY ---');
