# Manuscript Studio – Development Reflection Log

A living log for reviewing project progress, recording proposed changes, weighing trade-offs, and reflecting on what to build next.

---

## Log Entry 1 — Project Review & Roadmap Reflection

- **Date:** 4 December 2026
- **Baseline Version:** `v1.3.3` (branch `main`, commit `e0d7887`)
- **Automated Tests:** All 13 unit test groups in `test-suite.js` passing (`node test-suite.js`)
- **Codebase Footprint:** ~11,088 lines across 9 ES modules (`app.js`, `editor.js`, `db.js`, `fs-sync.js`, `github-sync.js`, `importer.js`, `compiler.js`, `sw.js`, `test-suite.js`), `index.html`, `styles.css`, and 4 Markdown guides. Zero external runtime dependencies or build step.

---

### 1. Where We Are Today

Manuscript Studio has matured from an initial offline writing prototype (`v1.0`) into a genuinely capable, local-first writing studio (`v1.3.3`).

**What is working well:**
- **Reliable local-first storage:** IndexedDB (`manuscript-studio-db`) with multi-project support, project rename/author editing, per-project paragraph indent, and clean three-root organisation (**Manuscript**, **Reference**, **Rubbish**).
- **Strong drafting workflow:** Dual-mode **WYSIWYG / Raw Markdown** editor (`Ctrl+Shift+M`), **Continuous View** for reading/editing across page boundaries, **Split-Screen Workspace** (`Ctrl+\`), automatic link handling, live word counts, and customisable typography/themes.
- **Solid multi-channel sync & import:**
  - **Direct GitHub Sync** with atomic Git Data API commits, custom branches, optional repo subfolders, SHA conflict detection, and optional auto-push.
  - **Desktop Local Folder Sync** (File System Access API) with `manuscript.json` manifests, multi-project folder protection, parent-workspace subfolder creation, and non-destructive pull prompts.
  - **Broad importers:** Manuscript Studio folders, `.md`/`.txt` heading splitters, Scrivener `.scriv` packages, and JSON project backups.
- **Built-in Studio Guides:** Sectioned, searchable, read-only manuals in the Navigator that open side-by-side in Split Screen without polluting book exports or repositories.
- **Export pipeline:** Selective compilation to Markdown, Plain Text, standalone HTML, and Print/PDF.

**Recent momentum (`v1.2.0` → `v1.3.3`):**
Rapid, well-scoped iterations added the version badge, Typewriter monospace default, WYSIWYG/Raw Markdown switch, project metadata editing, per-project paragraph indent, built-in Studio Guides, and local folder protection.

---

### 2. Changes Under Consideration

Each candidate below is grounded in a direct audit of the current codebase.

#### Tier 1 — Immediate Fixes, Mobile Usability & Data Safety

| ID | Proposed Change | Why / Codebase Evidence | Trade-offs & Considerations | Effort | Status |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **C-01** | **Fix Mobile & Narrow-Screen Usability** | Direct GitHub Sync is positioned for **PC ↔ Phone** writing, yet on viewports `≤ 768px` the Navigator slides off-screen (`left: -100%` in `styles.css`) and there is **no button in `index.html` or `app.js` to toggle `.mobile-open`**. The top bar (7+ labelled buttons) and status bar also lack compact mobile layouts, and HTML5 drag-and-drop does not work on touch screens. | Requires designing a clean mobile drawer button + backdrop, responsive top bar (collapsing secondary actions into an overflow menu or icon buttons), and optional up/down reorder buttons for touch devices. | Medium | Implemented (`v1.5.0`) |
| **C-02** | **Harden Save Lifecycle & Data Safety** | Edits use a 600 ms debounce timer (`editor.js`), but there is no `visibilitychange`, `pagehide`, or `beforeunload` handler to flush pending saves if a writer closes the tab or switches apps on a phone immediately after typing. Also, `selectItem()` in `app.js` triggers `editor.saveNow()` asynchronously without awaiting DB persistence before loading a folder's Continuous View, which can momentarily load stale content. | Very low risk; `visibilitychange` / `pagehide` flushes need care because IndexedDB transactions during `beforeunload` are best-effort, so flushing on `visibilitychange` (hidden) and `blur` is especially important on mobile. | Small | Implemented (`v1.5.0`) |
| **C-03** | **Fix Editor Formatting & Paste Rough Edges** | 1. **Underline is silently lost on save:** The toolbar (`U`), `Ctrl+U`, and Raw Markdown mode (`<u>...</u>`) support underline, but `htmlToMarkdown()` in `editor.js` has no `case 'u':` (stripping it on save) and `markdownToHtml()` escapes `<u>` so it renders literally.<br>2. **Rich-text paste clutter:** `handlePaste()` in `editor.js` only intercepts single URLs/Markdown links; pasting formatted text from Word, Google Docs, or web pages injects raw inline-styled HTML into `contenteditable`. | Supporting `<u>` in both directions keeps parity with the toolbar (or alternatively removing the underline button if strict pure-Markdown is preferred). Sanitising paste to plain text or clean semantic HTML improves stability immediately. | Small | Implemented (`v1.5.0`) |
| **C-04** | **Collapsible Navigator & Focus (Zen) Mode** | Writers on laptops and smaller monitors currently cannot hide the 290 px Navigator sidebar to maximise writing space, nor hide chrome (top bar / toolbar / status bar) for distraction-free drafting. | Pairs naturally with the mobile sidebar toggle (`C-01`) so desktop and mobile share a unified sidebar toggle state and shortcut (e.g. `Ctrl+Shift+B` or `F11`-style Focus Mode). | Small | Implemented (`v1.5.0`) |

#### Tier 2 — High-Value Writer Features

| ID | Proposed Change | Why / Codebase Evidence | Trade-offs & Considerations | Effort | Status |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **C-05** | **Find & Replace (In-Page & Project-Wide)** | Navigator search currently filters the sidebar tree by title/content (`matchesSearch` in `app.js`), but cannot highlight matches inside the prose, step through occurrences, or replace text across a chapter or whole novel (e.g. renaming a character or fixing recurring phrasing). | In-page Find & Replace differs slightly between `contenteditable` (WYSIWYG) and `<textarea>` (Raw Markdown); project-wide search-and-replace over IndexedDB Markdown content is clean and deterministic if paired with a preview list and undo/confirmation. | Medium | Implemented (`v1.5.0`) |
| **C-06** | **Document Inspector (Synopsis & Status) + Word-Count Goals** | The data model and sync formats **already store and serialise** `synopsis`, `status` (e.g. `Draft`, `Revised`, `Final`), and `project.settings.target_words` (default `50000`) in `db.js`, `fs-sync.js`, and `github-sync.js` — yet there is **no UI** to view or edit them. | Adding a collapsible Inspector drawer (or subtle header bar) plus a manuscript/session word-count progress bar unlocks existing infrastructure with zero schema migration. Must stay unobtrusive so the studio remains distraction-free. | Medium | Implemented (`v1.5.0`) |
| **C-07** | **Sync Conflict Diff Preview & Local Snapshots** | Currently, when GitHub Sync or Local Folder Sync detects a conflict or external changes, the writer must choose between overwriting or pulling blindly. Similarly, there is no built-in per-page snapshot history before a major rewrite. | Even a simple line-by-line diff modal before pull/overwrite (and an IndexedDB `snapshots` store for manual or pre-pull checkpoints) dramatically reduces anxiety around multi-device sync and heavy editing. | Medium–Large | Implemented (`v1.6.0`) |
| **C-08** | **Additional Export Formats (DOCX / EPUB) & Cross-Pane Live Sync** | Agents, editors, and beta readers frequently request `.docx` (Word) or `.epub` files. Separately, in Split Screen, editing a page in one pane while the same page or its parent Continuous View is open in the other pane does not live-sync edits between panes. | Generating valid `.docx` or `.epub` without external dependencies requires a lightweight client-side ZIP writer (store-only ZIP is ~100 lines of vanilla JS) plus clean XML templates. Worth checking whether `.docx` or `.epub` matters most first. | Medium–Large | Implemented (`v1.6.0`) |

#### Tier 3 — Architecture, Maintainability & Quality

| ID | Proposed Change | Why / Codebase Evidence | Trade-offs & Considerations | Effort | Status |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **C-09** | **Modularise `app.js` (3,257 lines)** | `app.js` currently orchestrates state, Navigator rendering, drag-and-drop, all 10+ modals, typography, sync flows, and Studio Guides in a single file. Adding new features (Inspector, Find & Replace, Mobile Drawer) will make it harder to navigate and test safely. | Zero-build ES modules support clean splitting (e.g. `navigator.js`, `modals-sync.js`, `modals-project.js`, `guides.js`), but remember to register any new JS files in `sw.js` `ASSETS_TO_CACHE`. | Medium | Partially implemented (`v1.6.0`) |
| **C-10** | **Deduplicate Shared Sync Helpers & Unify Version Metadata** | `fs-sync.js` and `github-sync.js` duplicate `formatFrontMatter` / `formatDiskFrontMatter`, `parseFrontMatter` / `parseDiskFrontMatter`, `prettifySegmentTitle`, `padIndex`, and manifest building. Also, version strings live separately in `app.js` (`APP_VERSION`), `index.html`, and `sw.js` (`CACHE_NAME`). | Extracting `sync-format.js` prevents subtle drift between Local Folder Sync and GitHub Sync. Rendering the version badge purely from `APP_VERSION` reduces manual sync points. | Small | Implemented (`v1.5.0`) |
| **C-11** | **Expand Automated Test Coverage** | `test-suite.js` has solid pure-function coverage for sync/import/compiler, but lacks Markdown ↔ HTML round-trip tests, `db.js` hierarchy/rubbish tests, and UI smoke tests for regressions. | Pure round-trip tests can run immediately in Node (with a lightweight DOM helper or pure parser tests); headless browser E2E tests (e.g. Playwright) could be optional dev-only tooling so the app itself stays zero-dependency. | Small–Medium | Partially implemented (`v1.5.0`) |

#### Tier 4 — Longer-Term Strategic Options (Recorded in `sync-architecture.md`)

| ID | Proposed Change | Notes | Effort | Status |
| :--- | :--- | :--- | :---: | :--- |
| **C-12** | **Non-GitHub Cloud Sync (WebDAV / Google Drive / Hosted DB)** | Useful only if writers need PC ↔ Phone sync without GitHub or want Reference image/mood-board uploads. Revisit once mobile UX and core writing tools are rock-solid. | Large | Deferred |

---

### 3. Suggested Sequence (What to Tackle Next)

If we want maximum real-world impact per iteration without destabilising the codebase:

1. **First — Stabilise & Polish (`v1.3.4`): `C-02` + `C-03` + `C-10`**
   - Quick, high-confidence wins: fix underline round-trip (or align toolbar), sanitise rich-text paste, flush pending saves on `visibilitychange` / `pagehide` / `selectItem`, and deduplicate the shared front-matter/manifest helpers.
2. **Second — True Mobile & Focus Experience (`v1.4.0`): `C-01` + `C-04`**
   - Unlocks the promised **PC ↔ Phone** workflow by making the Navigator accessible on mobile (`≤ 768px`), cleaning up narrow-screen toolbars/top bar, adding touch-friendly reordering, and giving desktop users a collapsible Navigator + Focus Mode.
3. **Third — Power Writing Tools (`v1.5.0`): `C-05` + `C-06`**
   - Adds **Find & Replace** (in-page and project-wide) and surfaces the **Document Inspector** (`synopsis`, `status`) and **Word-Count Goals** (`target_words`) that are already wired into IndexedDB and YAML front matter.
4. **Fourth — Modularisation & Safety Net (`v1.5.x` / `v1.6.0`): `C-09` + `C-07` + `C-11`**
   - Split `app.js` before adding heavier UI like Sync Diff Previews, Local Snapshots, or `.docx`/`.epub` export (`C-08`).

---

### 4. Decision & Reflection Tracker

Use this table to record what we decide to adopt, defer, modify, or drop as we review the log together.

| Date | ID(s) | Decision | Reflection / Notes |
| :--- | :--- | :--- | :--- |
| 2026-12-04 | C-01 – C-12 | Proposed | Initial baseline review at `v1.3.3` (`e0d7887`). Awaiting user prioritisation. |
| 2026-12-04 | C-01 – C-06, C-10, C-11 | Implemented (`v1.5.0`) | Built via `/goal` run in working tree for user review and branch testing before merging into `main`. New features isolated into `sync-format.js`, `find-replace.js`, and `inspector.js`. |
| 2026-12-04 | C-07, C-08, C-09 (partial), C-11 | Implemented (`v1.6.0`) | Added zero-dependency `.docx` and `.epub` export (`zip-export.js`), IndexedDB `snapshots` store + pre-pull Sync Diff Preview (`diff-snapshots.js`), and extracted `typography.js` and `guides.js` out of `app.js`. |

---

## Log Entry 2 — `v1.5.0` Implementation Summary & Next Reflection Points

- **Date:** 4 December 2026
- **Version:** `v1.5.0` (Service Worker cache `manuscript-studio-v21`)
- **Verification:**
  - All **18 unit test groups** in `test-suite.js` pass (`node test-suite.js`), covering underline round-trip & XSS safety, rich-text paste sanitisation, multi-line YAML front matter in `sync-format.js`, Find & Replace engine (case/whole-word/regex/literal/project-wide), Inspector & Word-Count Goals, Split-Screen targeting & secondary document selection, PWA cache list, HTML ID wiring, and `APP_VERSION` consistency.
  - All **12 JS files** pass `node --check` syntax verification and all **10 app ES modules** link cleanly in Node's native ESM loader.

### What Changed in `v1.5.0`
1. **Shared Sync Formatting (`sync-format.js`, `fs-sync.js`, `github-sync.js` — `C-10`):**
   - Extracted `slugify`, `padIndex`, `prettifySegmentTitle`, `formatFrontMatter`, `parseFrontMatter`, `collectFolderTitles`, and `buildProjectManifest` into `sync-format.js` with full backwards-compatible re-exports and safe multi-line YAML synopsis escaping (`\n`, `\"`, `\\`).
2. **Save Safety & Editor Fidelity (`editor.js`, `app.js`, `compiler.js` — `C-02`, `C-03`):**
   - `EditorInstance.saveNow()` now returns a `Promise`, awaited by `selectItem()`, `loadProject()`, and `selectGuide()` before switching documents or rendering Continuous View.
   - Added `visibilitychange`, `pagehide`, and `beforeunload` save-flush lifecycle handlers in `app.js`.
   - Fixed `<u>` underline round-trip between WYSIWYG and Markdown (safe attribute-free `<u>...</u>` parsing, `htmlToMarkdown` `case 'u'`, word-count tag handling, and Plain Text export stripping).
   - Added rich-text paste sanitisation (`stripUnsafeHtmlForPaste`, `normalisePastedPlainText`, `buildCleanPasteHtml`, plus inline style preservation for bold/italic/underline spans) so Word/Docs/web pastes stay clean.
3. **Mobile Drawer, Collapsible Desktop Sidebar, Touch Reorder & Focus Mode (`index.html`, `styles.css`, `app.js` — `C-01`, `C-04`):**
   - Added `#btn-toggle-sidebar` (`☰`, `Ctrl+Shift+B`) and `#sidebar-backdrop` to toggle `.mobile-open` on mobile (`≤ 768px`) and `.collapsed` on desktop.
   - Made `#top-bar`, `.editor-toolbar`, and `#status-bar` responsive across tablet (`≤ 1180px` / `≤ 1024px`) and mobile (`≤ 768px`).
   - Added `↑` / `↓` sibling reorder buttons in Navigator item actions (automatically visible on selected items for touch devices).
   - Added Distraction-Free Focus Mode (`✦ Focus` / `Ctrl+Shift+F`, exit via `Escape` or floating `Exit Focus · Esc` pill).
4. **In-Page & Project-Wide Find & Replace (`find-replace.js`, `index.html`, `styles.css`, `app.js` — `C-05`):**
   - Built pure search/replace engine + docked `#find-replace-bar` (`Ctrl+F` / `Ctrl+H`) working in both WYSIWYG and Raw Markdown modes (plus Continuous View) with `Aa`, `ab`, and `.*` toggles.
   - Added **Project-Wide Find & Replace** modal (`Ctrl+Shift+H`) scanning Manuscript and Reference with highlighted snippets, click-to-jump navigation, and confirmed batch replacement.
5. **Document Inspector & Word-Count Goals (`inspector.js`, `index.html`, `styles.css`, `app.js` — `C-06`):**
   - Surfaced per-page **Status** (with coloured Navigator dots and Manuscript breakdown pills) and **Synopsis / Beat Notes** (persisted to IndexedDB & YAML front matter).
   - Added **Manuscript Target** (`target_words`) and **Session Target** (`session_target_words`) progress bars plus a clickable status-bar `Goal:` badge (`Ctrl+Shift+I`).
6. **Split-Screen Two-Document Fix (`app.js`, `styles.css`, `user-guide.md`, `test-suite.js`):**
   - Enabled whole-pane click/focus activation on `#pane-primary` and `#pane-secondary` (fixing pane targeting when a read-only Studio Guide or empty view occupies the right pane).
   - Added a `◫` (*Open in Split Screen*) action button and `Alt+Click` shortcut on every Manuscript and Reference page/folder in the Navigator, dual-pane selection highlighting, live cross-pane sync on save, and smarter default secondary selection (`pickDefaultSecondaryItem`).
7. **PWA & Documentation (`sw.js`, `user-guide.md`, `readme.md`, `test-suite.js`):**
   - Registered `sync-format.js`, `find-replace.js`, and `inspector.js` in `sw.js` and bumped cache to `manuscript-studio-v21`.
   - Updated `user-guide.md` and `readme.md` with the new features and keyboard shortcuts.

### Suggested Manual Browser Checklist Before Merging
- Serve locally (`python3 -m http.server 8080`) and hard-refresh once so `manuscript-studio-v20` activates.
- Test desktop + mobile viewport (`DevTools → Device Toolbar ≤ 768px`): Navigator drawer open/close, tap-to-select auto-close, `↑`/`↓` reorder, and Inspector overlay drawer.
- Test WYSIWYG ↔ Raw Markdown round-trip with `<u>` underline and pasting rich formatted text from a web page or document.
- Test `Ctrl+F`, `Ctrl+H`, `Ctrl+Shift+H` (Project-Wide Replace), `Ctrl+Shift+F` (Focus Mode), and `Ctrl+Shift+I` (Inspector + Word-Count Goals).

### Still Open for Future Iterations
- **`C-09` (remaining):** Extract legacy sync/project/import modals out of `app.js` if desired
- **`C-11` (remaining):** Optional Playwright browser E2E smoke suite
- **`C-12`:** Non-GitHub cloud sync backends / Reference image attachments

---

## Log Entry 3 — `v1.6.0` Implementation Summary (Snapshots, Sync Diff Preview, DOCX/EPUB Export & Modularisation)

- **Date:** 4 December 2026
- **Version:** `v1.6.0` (IndexedDB `DB_VERSION = 3`, Service Worker cache `manuscript-studio-v22`)
- **What Changed:**
  1. **Local Page Snapshots & Pre-Pull Safety Backups (`db.js`, `inspector.js`, `diff-snapshots.js`, `app.js` — `C-07`):**
     - Upgraded IndexedDB schema to `v3` adding the `snapshots` object store (`project_id`, `item_id`, `title`, `path_label`, `content`, `synopsis`, `status`, `note`, `created_at`).
     - Added the **Snapshots** card inside the Document Inspector (`📸 Save`, `Diff`, `✕`, and `All Backups…` modal) with automatic safety snapshots taken before restoring a snapshot or pulling from GitHub/Disk.
  2. **Pre-Pull Sync Diff Preview (`diff-snapshots.js`, `github-sync.js`, `app.js` — `C-07`):**
     - Added non-destructive `previewPullFromGitHub()` in `github-sync.js` and `computeTreeSyncDiff()` + `computeLineDiff()` + XSS-safe `renderDiffHtml()` in `diff-snapshots.js`.
     - Added **🔎 Preview Pull Diff** to both the **Direct GitHub Sync** and **Local Folder Sync** modals showing Added / Modified / Removed / Unchanged counts and expandable line-by-line diffs before pulling.
  3. **Zero-Dependency `.docx` & `.epub` Export (`zip-export.js`, `compiler.js`, `app.js` — `C-08`):**
     - Built a pure-JS IEEE CRC-32 + PKZIP (STORE) archive writer (`buildZipArchive`), OOXML Word generator (`buildDocxArchive` with styles, title page, page breaks, clickable external hyperlinks, bold/italic/underline/strikethrough/code, quotes, lists, and per-project paragraph indent), and EPUB 3 + EPUB 2 NCX e-book generator (`buildEpubArchive`).
     - Added **Microsoft Word (`.docx`)** and **E-Book (`.epub`)** options to the Export Manuscript modal.
  4. **Modularisation (`typography.js`, `guides.js`, `app.js` — `C-09`):**
     - Extracted Typography settings & modal into `typography.js` and Built-In Studio Guides into `guides.js`, reducing `app.js` size even while adding `v1.6.0` features.
  5. **PWA Cache & Documentation (`sw.js`, `user-guide.md`, `readme.md`, `test-suite.js`):**
     - Cached all 4 new modules in `sw.js` (`manuscript-studio-v22`), updated `user-guide.md` and `readme.md`, and expanded `test-suite.js` (plus Python `zipfile` + strict XML/XHTML validation of generated `.docx` and `.epub` files).
