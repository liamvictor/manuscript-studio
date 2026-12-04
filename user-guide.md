# Manuscript Studio – Complete User Guide & Reference Manual

Welcome to **Manuscript Studio**, a local-first writing environment built for novelists, biographers, screenwriters, and researchers. This guide explains every feature of the studio, from initial drafting to Git synchronisation and final export.

---

## 1. Quick Start & Core Philosophy

Manuscript Studio is designed to keep you focused on writing while giving you complete ownership of your words.
* **Local-First & Offline:** All projects, documents, and reference notes are saved locally in your browser's IndexedDB database. You can work without an internet connection indefinitely.
* **No Word Count Limits:** Unlike applications that rely on `localStorage` (capped at 5 MB), IndexedDB supports large multi-volume manuscripts exceeding 100,000+ words without slowdown.
* **Plain Markdown Under the Hood:** The distraction-free WYSIWYG editor stores your prose as clean, standard Markdown. Your files remain universally readable in any text editor.

### How Much Space Does a 300-Page Novel Take?
A typical 300-page novel (**75,000–90,000 words**) is very lightweight across every layer:
* **Browser Database (IndexedDB):** **Under 1 MB** (roughly 450–550 KB of plain Markdown text plus outlines and metadata). Browsers typically allow gigabytes of IndexedDB storage per site, so you can comfortably store hundreds of books locally.
* **Browser Performance:** Individual chapters and pages (~1,500–4,000 words) edit instantaneously with debounced auto-save (600 ms). On mobile phones, editing by chapter or part keeps the layout fastest; on desktop, even opening the entire book in Continuous View uses only a few megabytes of RAM.
* **GitHub Repository:** Compressed by Git, a 300-page novel starts at around **200–250 KB** and typically stays under **2–10 MB** even after 500+ revision commits—a tiny fraction of GitHub's ~1 GB recommended repository size. *(See [sync-architecture.md](sync-architecture.md) for the full breakdown.)*

---

## 2. The Navigator & Project Structure

The left sidebar represents your **Navigator**, the central hub for organising your project.

### The Project Roots & Built-In Studio Guides
Each project is structured into three primary root sections, plus a built-in **Guides** section:
1. **Manuscript:** The book itself. Only items placed inside the Manuscript root are included when exporting the book.
2. **Reference:** Outlines, character sheets, world-building lore, timelines, and background notes. These notes are excluded from book export but can be viewed side-by-side with your manuscript pages.
3. **Rubbish:** A safe holding area for deleted items. Items in Rubbish can be restored to their original location at any time or emptied permanently.
4. **📚 Guides (Built-In & Read-Only):** Sectioned manuals—including the **Complete User Guide**, **GitHub Sync Guide**, and **Sync Architecture**—available automatically in every project without bloating your book's files, exports, local folders, or GitHub repositories. Click any section to read it, click **◫** to open it side-by-side in Split Screen, or click **Hide** when you no longer need it (re-open anytime via **?** or `F1`).

### Creating & Managing Items
* **Add Page (`+ 📄 Page` or `Ctrl+N`):** Creates a new document inside the currently selected folder or alongside the selected page.
* **Add Folder (`+ 📁 Folder`):** Creates a new grouping folder (useful for Parts, Chapters, or Sections).
* **Inline Renaming:** Double-click any title in the Navigator (or click the ✏️ pencil icon) to edit its name inline. Press `Enter` to confirm or `Escape` to cancel.
* **Duplication (📋):** Creates an exact deep clone of any document or folder with all child pages intact.
* **Move to Rubbish (🗑️):** Moves unwanted items to the Rubbish folder.
* **Restore (↩):** Restores an item from Rubbish back to its previous position.
* **Empty Rubbish:** Permanently purges all items currently in the Rubbish root.

### Drag-and-Drop & Touch Reordering
* Drag any item up or down to reorder chapters and scenes on desktop.
* Hover over the middle of a folder to nest items inside it.
* Drop indicators appear above, below, or around folders to provide clear visual feedback before dropping.
* On phones, tablets, or whenever you prefer keyboard/click controls, use the **↑** and **↓** buttons on the selected item in the Navigator to reorder pages and folders cleanly.
* Click **☰** in the top-left corner (or press `Ctrl+Shift+B`) to collapse the Navigator sidebar on desktop or slide open the Navigator drawer on mobile.

---

## 3. Writing, Continuous View & Split Screen

### Distraction-Free WYSIWYG & Raw Markdown Editor
The editor offers both a rich-text **WYSIWYG** view and a **Raw Markdown** source view—switch between them at any time using the **`WYSIWYG | Markdown`** toggle on the right of the editor toolbar (or press `Ctrl+Shift+M` / `Cmd+Shift+M`). In Split Screen, each pane can even be switched independently.
* **Bold:** `Ctrl+B` (or `Cmd+B`)
* **Italic:** `Ctrl+I` (or `Cmd+I`)
* **Headings:** `Ctrl+1`, `Ctrl+2`, `Ctrl+3`
* **Normal Paragraph:** `Ctrl+0`
* **Scene Divider (`***`):** Inserts a classic three-asterisk scene break.
* **Links (`Ctrl+K` / `Cmd+K` or `🔗 Link`):** Insert or edit clickable links in both Manuscript pages and Reference notes. Typing or pasting a bare `https://` URL converts it into a clickable link automatically, and standard Markdown links (`[Link Text](https://example.com)`) are also supported. Click any link to open, edit, or unlink it (or `Ctrl+Click` to open it straight away).
* **Blockquotes & Lists:** Available directly from the editor toolbar.
* **Debounced Auto-Save:** Content saves automatically after every keystroke, indicated by the green **"All changes saved"** status badge in the footer.

### Continuous View
* Clicking an individual page opens that single page.
* **Clicking any Chapter folder or Part folder** activates **Continuous View**: all descendant pages are stacked vertically into a single seamless continuous scroll.
* You can read through or edit across page boundaries without switching back and forth between individual files.
* Double-clicking the **Manuscript** root header opens the entire book in Continuous View!

### Split-Screen Workspace (`Ctrl+\`)
* Click the **◫ Split Screen** button in the top navigation bar (or press `Ctrl+\`).
* The central workspace divides into two independent side-by-side panes:
  * **Primary (Left):** Draft your scene.
  * **Secondary (Right):** Open any second document, chapter folder, outline, Reference note, or Studio Guide simultaneously.
* **Opening a second document on the right:** Click the **◫** button on any page or folder in the Navigator, `Alt+Click` any Navigator item, or click anywhere inside the right-hand pane (including on a read-only Guide or pane header) to make it the active pane and then click any page in the Navigator.
* The active pane is highlighted with a blue top accent bar so you can always see which side will receive your next Navigator selection. Editing the same document in both panes automatically keeps the opposite pane in sync on save.

### Distraction-Free Focus Mode (`Ctrl+Shift+F`)
* Click **✦ Focus** in the top bar (or press `Ctrl+Shift+F` / `Cmd+Shift+F`) to hide the top bar, Navigator, Inspector, and status bar for uninterrupted drafting.
* Press `Escape` (or click the subtle **Exit Focus · Esc** pill in the top-right corner) to return to the full workspace.

### Find & Replace (`Ctrl+F`, `Ctrl+H`, `Ctrl+Shift+H`)
* **In-Page Find & Replace:** Press `Ctrl+F` (`Cmd+F`) to find in the active page or Continuous View, or `Ctrl+H` (`Cmd+H`) to open with Replace controls expanded. Supports **Match Case (`Aa`)**, **Whole Word (`ab`)**, and **Regular Expressions (`.*`)** in both WYSIWYG and Raw Markdown modes.
* **Project-Wide Find & Replace:** Click **Project-Wide…** in the Find bar (or press `Ctrl+Shift+H` / `Cmd+Shift+H`) to search across every page in **Manuscript** and **Reference**, preview highlighted snippets by line number, click any hit to jump straight to it, or run a confirmed **Replace All in Project** (Rubbish and Studio Guides are never modified).

### Document Inspector & Word-Count Goals (`Ctrl+Shift+I`)
* Click **ⓘ Inspector** in the top bar (or click the **Goal** badge in the status bar, or press `Ctrl+Shift+I`) to open the right-hand Inspector panel:
  * **Status:** Tag each page as *Draft*, *Outline*, *First Revision*, *Second Revision*, *Final*, or *Notes*. Non-default statuses show a coloured indicator dot in the Navigator and are stored cleanly in each file's YAML front matter when syncing to disk or GitHub.
  * **Synopsis / Beat Notes:** Keep a brief scene summary or editing notes alongside each page—automatically saved and synced in YAML front matter.
  * **Word-Count Goals:** Track progress against your **Manuscript Target** (saved per project) and your **Session Target** (with a one-click **Reset** button), plus a status breakdown across all Manuscript pages.
  * **Local Snapshots & Diff History:** Capture labelled checkpoints of any page before a major rewrite (**📸 Save**), inspect line-by-line diffs against the live draft (**Diff**), and restore safely (automatically saving a backup of your current page first). Click **All Backups…** to browse all project snapshots, including automatic pre-pull backups.

---

## 4. Typography & Interface Appearance

Personalise the visual environment to match your reading preferences:
* Click the **Aa Fonts & Appearance** button in the top bar (or the **Aa** button in the Navigator header).
* **Interface (UI) Font:** Choose between **System Sans (Default)**, **Modern Clean (Inter)**, **Book Serif**, **Humanist**, or **Monospace**.
* **Interface Scale:** Adjust UI font size from 11&nbsp;px to 20&nbsp;px.
* **Manuscript Font:** Select **Typewriter Monospace (Default)**, **Book Serif (Georgia / Garamond)**, **Modern Sans**, or **High Legibility (Atkinson Hyperlegible)**.
* **Manuscript Font Size:** Adjust text size from 13&nbsp;px to 30&nbsp;px with quick `A−` / `A+` buttons or keyboard shortcuts (`Ctrl+=` / `Ctrl+-`).
* **Line Spacing:** Choose between Compact (1.5), Standard (1.8), or Relaxed (2.1).
* **Theme Toggle (🌙 / ☀️):** Switch between Light Studio and Dark Room colour palettes.

---

## 5. Multi-Device Sync, GitHub Sync & Collaboration

Manuscript Studio keeps a fast offline copy of your project in your browser's IndexedDB database, and gives you two ways to synchronise across devices: **Direct GitHub Sync** (works on PC, Mac, Linux, iPhone, and Android) and **Local Folder Sync** (desktop Chromium browsers).

> **Setting up GitHub Sync or collaborating with another writer?** Read the step-by-step walkthrough in **[github-sync-guide.md](github-sync-guide.md)**—covering creating a new book, saving locally and to GitHub, joining an existing repository, working with branches, and reviewing and merging Pull Requests.
>
> For a technical comparison of all current and planned storage/sync options, see [sync-architecture.md](sync-architecture.md).

### Option A: Direct GitHub Sync (PC ↔ PC and PC ↔ Phone)

Direct GitHub Sync lets you write on your computer, push a clean Git commit, and pick up right where you left off on your phone or second computer—no backend server required.

#### One-Time Setup
1. Create a **private repository** on GitHub (for example, `your-username/my-novel`).
2. Create a **Fine-Grained Personal Access Token** on GitHub:
   * Go to **GitHub Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   * Under **Repository access**, choose **Only select repositories** and pick your book's repository.
   * Under **Repository permissions**, set **Contents** to **Read and write**.
   * Generate and copy the token.
3. In Manuscript Studio, click **☁️ GitHub Sync** in the top bar.
4. Enter your repository (`your-username/my-novel`), branch (`main`), optional subfolder (useful if storing several books in one repo), and paste your token.
5. Click **🔍 Test Connection**, then **Save Settings**.

#### Daily Multi-Device Workflow (PC ↔ Phone)
* **Before you start writing on a device:** Open **☁️ GitHub Sync** and click **🔎 Preview Pull Diff** to inspect incoming line-by-line changes before pulling, or click **⬇️ Pull from GitHub** directly (modified local pages are automatically saved as safety snapshots before pulling).
* **When you finish a session:** Open **☁️ GitHub Sync**, enter an optional commit message (e.g. *"Draft Chapter 3"*), and click **⬆️ Push to GitHub** (or tick **Auto-push** to push automatically 4 seconds after edits).
* **Conflict Protection:** If you forgot to pull and another device has pushed newer commits, Manuscript Studio detects the newer commit SHA and warns you instead of silently overwriting remote work.
* **Token Privacy:** Your token is stored only in that browser's local IndexedDB and is never written to GitHub or included in JSON backups.

### Collaborating with Other Writers via GitHub

You can co-write or work with an editor using a **shared private GitHub repository**:

1. Invite your co-author or editor to the private repository on GitHub (**Repository Settings → Collaborators**).
2. Each writer creates their own fine-grained Personal Access Token for that repository and connects Manuscript Studio on their own computer or phone.
3. **Recommended Branch & Pull Request Workflow:**
   * Keep the approved manuscript on `main`.
   * Have each collaborator enter their own branch name in **☁️ GitHub Sync** (for example, `sam-edits` or `chapter-5-draft`). If the branch does not exist yet, Manuscript Studio creates it from `main` on the first push.
   * Collaborators push their edits to their branch and open a **Pull Request** on GitHub.
   * Because every page is stored as a clean numbered Markdown file, GitHub displays clear line-by-line prose diffs where you can comment on individual sentences before merging into `main`.
   * Once merged, every writer switches to `main` and clicks **⬇️ Pull from GitHub**.
4. **Taking Turns on `main`:** For two people working sequentially, both can use `main` directly—just **Pull** before starting and **Push** when finished. Conflict detection protects against accidental overwrites.

### Option B: Desktop Local Folder Synchronisation

On desktop Chromium browsers (Chrome, Edge, Brave), you can also mirror your project directly to a local directory on disk (such as a local Git clone, Dropbox, Google Drive, OneDrive, or Syncthing folder):
1. Click **Link Local Folder** in the top navigation bar.
2. Select a local folder (either an empty directory, a shared parent folder holding your projects, or an existing Manuscript Studio folder / local Git repository).
   * **Multi-project protection:** Each project links to its own local folder and records its `projectId` in `manuscript.json`. If you switch projects and select a folder belonging to another project, Manuscript Studio blocks the overwrite and prompts you to choose or create a separate folder. If you select a parent folder containing other projects, it offers to create a dedicated `<project-slug>/` subfolder automatically.
   * **Existing folders are protected:** If the selected folder already contains `Manuscript/`, `Reference/`, or `manuscript.json` for this project, Manuscript Studio will **not** overwrite it automatically—instead it offers to **Pull from Disk** into your project first.
3. The studio generates and reads a numbered hierarchy with a `manuscript.json` manifest (preserving exact folder titles and metadata):
   ```
   My-Novel/
   ├── manuscript.json
   ├── Manuscript/
   │   ├── 01-part-one/
   │   │   ├── 01-chapter-one/
   │   │   │   ├── 01-opening-scene.md
   │   │   │   └── 02-confrontation.md
   │   │   └── 02-chapter-two/
   │   │       └── 01-the-archives.md
   └── Reference/
       ├── 01-outline/
       │   └── 01-book-outline-example.md
       └── 02-reference-notes/
           └── 01-character-subject-template.md
   ```
4. **Clean Git Diffs:** Front matter metadata (`title`, `status`, `synopsis`) is stored cleanly at the head of each `.md` file.
5. **Two-Way Pull:** If you run `git pull` in the local repository or edit files in VS Code, click **Pull from Disk** to reload external changes into your Navigator.

---

## 6. Importing Existing Manuscripts

Click **📥 Import** in the top bar to ingest existing work:
1. **Manuscript Studio Folder (`Manuscript/` + `Reference/`):** Select any local Manuscript Studio directory (works in all desktop browsers, including Firefox and Safari). Imports `Manuscript/`, `Reference/`, YAML front matter, and `manuscript.json` into a new project without touching files on disk.
2. **Markdown (`.md`) & Plain Text (`.txt`):** Automatically splits single files into chapters and scenes based on heading markers (`# Chapter`, `## Scene`) or scene divider asterisks (`***`).
3. **Scrivener Projects (`.scriv`):** Select your `.scriv` project folder. The studio reads the internal `.scrivx` XML manifest, reconstructs the folder tree, and decodes the internal `.rtf` text files into clean Markdown.
4. **Backup Restores (`.json`):** Restore a full project archive exported from **Manage Projects** in one step.

---

## 7. Multi-Format Export

When you are ready to share or publish your manuscript:
1. Click **📑 Export** in the top navigation bar.
2. Tick or untick chapters and scenes to select exactly what to include.
3. Choose your export format:
   * **Microsoft Word (`.docx`):** Standards-compliant Word document with styled headings, book typography, title page, clickable hyperlinks, blockquotes, lists, and chapter page breaks—generated 100% offline.
   * **E-Book (`.epub`):** Standards-compliant EPUB 3 package (with EPUB 2 NCX fallback) ready for Apple Books, Calibre, Kobo, and Kindle Previewer—generated 100% offline.
   * **Print / PDF (`.pdf`):** Formatted print preview with chapter page breaks, book typography, and configurable margins.
   * **Markdown (`.md`):** Stitched single manuscript file with clean headings and scene breaks.
   * **Self-Contained HTML (`.html`):** Standalone styled webpage ready for sharing or browser reading.
   * **Plain Text (`.txt`):** Clean text with formatting syntax stripped out.
4. Customise the title page, author name, and scene separator (e.g. `* * *` or `#`).

---

## 8. Keyboard Shortcuts Cheat Sheet

| Action | Shortcut |
| :--- | :--- |
| **New Page** | `Ctrl + N` (or `Cmd + N`) |
| **Toggle Navigator Sidebar** | `Ctrl + Shift + B` (or `Cmd + Shift + B`) |
| **Toggle Split-Screen** | `Ctrl + \` (or `Cmd + \`) |
| **Toggle Focus (Zen) Mode** | `Ctrl + Shift + F` (or `Cmd + Shift + F`) |
| **Toggle Document Inspector & Goals** | `Ctrl + Shift + I` (or `Cmd + Shift + I`) |
| **Toggle WYSIWYG / Raw Markdown** | `Ctrl + Shift + M` (or `Cmd + Shift + M`) |
| **Find in Active View** | `Ctrl + F` (or `Cmd + F`) |
| **Find & Replace in Active View** | `Ctrl + H` (or `Cmd + H`) |
| **Find & Replace Across Project** | `Ctrl + Shift + H` (or `Cmd + Shift + H`) |
| **Bold** | `Ctrl + B` (or `Cmd + B`) |
| **Italic** | `Ctrl + I` (or `Cmd + I`) |
| **Underline** | `Ctrl + U` (or `Cmd + U`) |
| **Insert / Edit Link** | `Ctrl + K` (or `Cmd + K`) |
| **Heading 1 / 2 / 3** | `Ctrl + 1` / `Ctrl + 2` / `Ctrl + 3` |
| **Normal Paragraph** | `Ctrl + 0` |
| **Increase Writing Font Size** | `Ctrl + =` / `Ctrl + +` |
| **Decrease Writing Font Size** | `Ctrl + -` / `Ctrl + _` |
| **Force Immediate Save** | `Ctrl + S` |
| **Open Studio Guides** | `F1` |
